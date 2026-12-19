// Raspberry Pi Pico (RP2040) board emulator: rp2040js running MicroPython,
// headless and DOM-free, behind the BoardEmulator interface (see index.ts for
// the API in short).
//
// Time: one CPU cycle = 8 ns (125 MHz). The chip's own clock (rp2040js
// SimulationClock) is only ever advanced from run(), by the cycles of the
// executed instructions, or, while the core sleeps (WFI), straight to the next
// alarm, so results depend on the program and the inputs only, never on the
// wall clock. Pin events carry the cycle they happened at.
//
// Pins: gp0..gp28, 3.3 V logic. gp26..gp28 have ADC channels 0..2 (the
// temperature sensor, channel 4, is set with setTemperature). An output
// reads back through the circuit (setInputs). Until the circuit has reported
// once, inputs follow the pad itself (output level, pull-up/down), so a bare
// emulator never reads random values. Input levels are always driven: the
// circuit's digital value is applied to every pin on every setInputs.
// DriveCode: H/L output, P input with pull-up, Z any other input (pull-down
// and bus-keeper are shown as Z: DriveCode has no letter for them). Pins
// taken over by UART, I2C or SPI are not driven electrically (bus devices are
// host models, see i2c/spi below), they show as Z.
//
// Patched from the host side (rp2040js itself is not forked), see install*():
// - UART: the library keeps the TX interrupt asserted for ever, which makes
//   MicroPython's UART(...) hang; the TX interrupt is never raised here.
// - I2C: devices are I2cBus models; scan() and zero-length writes work, an
//   address nobody answers is a NACK like on real hardware.
// - PIO and the second core are not supported: see warnings().

import { GPIOPinState, Simulator, USBCDC, type RP2040, type RPI2C } from 'rp2040js';
import type {
  BoardElectrical, BoardEmulator, BoardInputs, BoardSpec, DriveCode, IoPinDef, PinEvent, SerialPortDef, SliceResult,
} from '../board';
import { I2cBus } from '../avr/i2c';
import { SpiPort } from '../avr/spi';
import { buildLittleFs, LFS_BLOCK_COUNT, LFS_BLOCK_SIZE, type LittleFsFiles } from './littlefs';
import { SoftI2cSlave } from './softi2c';
import { loadFirmwareInto } from './uf2';

export const PICO_CLOCK_HZ = 125_000_000;
/** Nanoseconds of emulated time per CPU cycle. */
const NS_PER_CYCLE = 1e9 / PICO_CLOCK_HZ;
export const PICO_FLASH_BYTES = 2 * 1024 * 1024;
/** Where MicroPython's file system starts in the 2 MiB flash (the last 1408 KiB). */
export const PICO_FS_OFFSET = PICO_FLASH_BYTES - LFS_BLOCK_COUNT * LFS_BLOCK_SIZE;

/** The Pico's io pins in a fixed order: gp0..gp28 (drive strings and inputs use it). gp26..gp28 are ADC pins. */
export const PICO_IO: readonly IoPinDef[] = Array.from({ length: 29 }, (_, n) => ({ id: `gp${n}`, analog: n >= 26 }));

/** RP2040 pads at 3.3 V (datasheet figures, rounded; the default 4 mA drive setting). */
export const PICO_ELECTRICAL: BoardElectrical = {
  rails: { '3v3': 3.3, vsys: 5, vbus: 5 },
  vcc: 3.3,
  outputOhms: 100,
  pullupOhms: 60_000,
  inputOhms: 1e8,
  // VIH min 0.7 * 3.3 V, VIL max 0.3 * 3.3 V (datasheet, 3.3 V IOVDD).
  highAbove: 2.31,
  lowBelow: 0.99,
};

export const PICO_SERIAL_USB: SerialPortDef = { id: 'usb', name: 'USB serial (REPL)' };
export const PICO_SERIAL_UART0: SerialPortDef = { id: 'uart0', name: 'UART0' };
export const PICO_SERIAL_UART1: SerialPortDef = { id: 'uart1', name: 'UART1' };
export const PICO_SERIAL_PORTS: readonly SerialPortDef[] = [PICO_SERIAL_USB, PICO_SERIAL_UART0, PICO_SERIAL_UART1];

/** An unsupported feature the program used. Reported once per feature. */
export interface PicoWarning {
  feature: 'pio' | 'second-core';
  message: string;
  /** CPU cycle of the first use. */
  cycle: number;
}

export interface PicoAssets {
  /** The RP2040 boot ROM, 16 KiB (little-endian bytes or 4096 words). */
  bootrom: Uint8Array | Uint32Array;
  /**
   * Which boot ROM that is: 'open' (the open-source replacement Gatehouse ships), or 'b1' / 'b2' (the user's own
   * image, imported in the desktop app). Default 'open'.
   */
  bootromKind?: 'open' | 'b1' | 'b2';
  /** The user's own ROM was there but could not be used (damaged, changed): the open ROM is in `bootrom` instead. */
  bootromRejected?: boolean;
  /** MicroPython RPI_PICO firmware: a UF2 file, or a raw flash image. */
  firmware: Uint8Array;
}

export interface PicoOptions extends PicoAssets {
  /** The user's files (main.py, modules...) for MicroPython's file system. */
  files?: LittleFsFiles;
  /** Or a ready-made file system image (see buildLittleFs); wins over `files`. */
  fsImage?: Uint8Array;
  /** Temperature the on-chip sensor reports, degrees Celsius (default 27). */
  temperatureC?: number;
  /** Called once for each unsupported feature the program uses. */
  onWarning?: (warning: PicoWarning) => void;
}

const CODES: Record<number, DriveCode> = {
  [GPIOPinState.Low]: 'L',
  [GPIOPinState.High]: 'H',
  [GPIOPinState.Input]: 'Z',
  [GPIOPinState.InputPullUp]: 'P',
  [GPIOPinState.InputPullDown]: 'Z',
  [GPIOPinState.InputBusKeeper]: 'Z',
};

const STANDARD_BAUDS = [110, 300, 600, 1200, 2400, 4800, 9600, 14400, 19200, 28800, 38400, 57600, 76800, 115200, 230400, 460800, 921600, 1000000, 2000000];
const ADC_PINS = [26, 27, 28];
const ADC_TEMP_CHANNEL = 4;
const ADC_VSYS_CHANNEL = 3;
/** ADC reference. */
const ADC_VREF = 3.3;
const USB_FRAME_NS = 1_000_000;
const USB_FRAME_BYTES = 64;
/** PIO CTRL register: state machine enable bits. */
const PIO_CTRL = 0x000;
const PIO_SM_ENABLE = 0xf;
/** SIO FIFO registers (the inter-core mailbox): FIFO_ST, FIFO_WR, FIFO_RD. */
const SIO_FIFO_FIRST = 0x050;
const SIO_FIFO_LAST = 0x05c;
const UARTTXINTR = 1 << 5;
/** I2C raw interrupt bit TX_EMPTY. */
const I2C_R_TX_EMPTY = 1 << 4;

type RPUARTPeripheral = RP2040['uart'][number];
type RPSPIPeripheral = RP2040['spi'][number];
type Mutable<T> = { -readonly [K in keyof T]: T[K] };

interface RxQueue {
  bytes: number[];
  /** A frame of the head byte is on the line (its alarm is scheduled). */
  busy: boolean;
}

/** The 12-bit ADC code of a voltage. */
export function adcCode(volts: number): number {
  return Math.min(4095, Math.max(0, Math.round((volts / ADC_VREF) * 4096)));
}

/** The ADC code the on-chip temperature sensor gives at `celsius` (V = 0.706 - 0.001721 * (T - 27), datasheet 4.9.5). */
export function temperatureCode(celsius: number): number {
  return adcCode(0.706 - 0.001721 * (celsius - 27));
}

export class PicoEmulator implements BoardEmulator {
  readonly clockHz = PICO_CLOCK_HZ;
  readonly io = PICO_IO;
  readonly electrical = PICO_ELECTRICAL;
  /** I2C0 and I2C1 as masters: attach device models (I2cBus, same as the AVR boards). */
  readonly i2c: readonly [I2cBus, I2cBus] = [new I2cBus(), new I2cBus()];
  /** SPI0 and SPI1 as masters: set a handler for the device on the bus (chip selects are plain pins). */
  readonly spi: readonly [SpiPort, SpiPort] = [new SpiPort(), new SpiPort()];

  private readonly bootrom: Uint32Array;
  /** The kind of boot ROM this chip starts with (see PicoAssets.bootromKind). */
  readonly bootromKind: 'open' | 'b1' | 'b2';
  readonly bootromRejected: boolean;
  private readonly flashImage: Uint8Array;
  private readonly onWarning?: (w: PicoWarning) => void;
  private temperatureC: number;

  private sim!: Simulator;
  private mcu!: RP2040;
  private cdc!: USBCDC;
  /** Cycles of chips already replaced by a watchdog reset (the board's cycle counter keeps counting). */
  private cycleBase = 0;
  /** The run() slices so far ask for the chip to be at this board cycle. */
  private deadline = 0;
  /** Set by peripherals during a step: the run loop must look at `halted` / `resetPending`. */
  private attention = false;
  private halted = false;
  private resetPending = false;

  private pinCodes: string[] = [];
  private lastDrives = '';
  private events: PinEvent[] = [];
  private serial: Record<string, number[]> = {};
  private lastInputs: BoardInputs | null = null;
  private appliedInputs: boolean[] = [];
  /** What the pad would read without a bit-banged I2C device pulling it low, per pin. */
  private naturalInputs: boolean[] = [];
  private slaveLow: boolean[] = [];
  /** Bit-bang I2C decoders by pin (both pins of a pair point to the same one), see softi2c.ts. */
  private softI2c: ({ slave: SoftI2cSlave; sda: number; scl: number } | undefined)[] = [];
  private circuitDriven = false;
  private wired: ReadonlySet<string> = new Set();
  private warned = new Map<PicoWarning['feature'], PicoWarning>();
  private logCounts = new Map<string, number>();
  private rx: Record<string, RxQueue> = {};

  constructor(options: PicoOptions) {
    this.bootrom = options.bootrom instanceof Uint32Array ? options.bootrom : toWords(options.bootrom);
    if (this.bootrom.length !== 4096) throw new Error('The boot ROM must be 16 KiB');
    this.bootromKind = options.bootromKind ?? 'open';
    this.bootromRejected = options.bootromRejected === true;
    this.onWarning = options.onWarning;
    this.temperatureC = options.temperatureC ?? 27;
    // Flash: erased (0xff), firmware, then the file system for MicroPython.
    this.flashImage = new Uint8Array(PICO_FLASH_BYTES).fill(0xff);
    loadFirmwareInto(this.flashImage, options.firmware);
    const fs = options.fsImage ?? (options.files ? buildLittleFs(options.files) : null);
    if (fs) {
      if (fs.length > PICO_FLASH_BYTES - PICO_FS_OFFSET) throw new Error('The file system image is larger than the flash space for it');
      this.flashImage.set(fs, PICO_FS_OFFSET);
    }
    this.build();
    this.lastDrives = this.pinCodes.join('');
  }

  /** CPU cycles since reset (a watchdog reset, machine.reset(), does not restart the count). */
  get cycles(): number {
    return this.cycleBase + Math.round(this.sim.clock.nanos / NS_PER_CYCLE);
  }

  /** Unsupported features the program has used so far, in order. */
  warnings(): readonly PicoWarning[] {
    return [...this.warned.values()];
  }

  /** The program used the second core (_thread): the board stopped executing (time still advances). */
  get stopped(): boolean {
    return this.halted;
  }

  /** Messages the emulated chip logged (count per distinct message): notes of rp2040js, never printed anywhere. */
  diagnostics(): ReadonlyMap<string, number> {
    return this.logCounts;
  }

  /** Temperature the on-chip sensor reports (ADC channel 4), degrees Celsius. */
  setTemperature(celsius: number): void {
    this.temperatureC = celsius;
    this.mcu.adc.channelValues[ADC_TEMP_CHANNEL] = temperatureCode(celsius);
  }

  /**
   * Rebuild the chip from the same flash image: as if the reset button was
   * pressed. The cycle counter starts at 0 again, queued serial input and
   * pending events are dropped; attached I2C / SPI models stay.
   */
  reset(): void {
    this.cycleBase = 0;
    this.deadline = 0;
    this.events = [];
    this.serial = {};
    this.warned.clear();
    this.build();
    this.lastDrives = this.pinCodes.join('');
    this.applyLastInputs();
  }

  drives(): string {
    return this.lastDrives;
  }

  run(cycles: number): SliceResult {
    const start = this.cycles;
    const drives = this.lastDrives;
    this.deadline += Math.max(0, Math.floor(cycles));
    // The emulated clock is advanced only here (see the top of the file).
    let { core, clock } = this.parts();
    let endNs = (this.deadline - this.cycleBase) * NS_PER_CYCLE;
    while (clock.nanos < endNs) {
      if (this.attention) {
        if (this.resetPending) {
          this.softReset();
          ({ core, clock } = this.parts());
          endNs = (this.deadline - this.cycleBase) * NS_PER_CYCLE;
          continue;
        }
        // Halted: time passes, alarms (PWM, timers...) still run, no instruction does.
        clock.tick(endNs - clock.nanos);
        continue;
      }
      if (core.waiting) {
        // Asleep (WFI/WFE): jump to the next alarm, at most to the end of the slice, in whole cycles.
        const toAlarm = clock.nanosToNextAlarm;
        const step = toAlarm > 0 ? Math.min(toAlarm, endNs - clock.nanos) : endNs - clock.nanos;
        clock.tick(Math.max(NS_PER_CYCLE, Math.ceil(step / NS_PER_CYCLE) * NS_PER_CYCLE));
      } else {
        clock.tick(core.executeInstruction() * NS_PER_CYCLE);
      }
    }
    const result: SliceResult = { start, end: this.cycles, drives, events: this.events, serial: this.serial };
    this.events = [];
    this.serial = {};
    return result;
  }

  setInputs(inputs: BoardInputs): void {
    this.circuitDriven = true;
    this.lastInputs = { digital: [...inputs.digital], analog: [...inputs.analog], ...(inputs.ifZ ? { ifZ: [...inputs.ifZ] } : {}), ...(inputs.ifP ? { ifP: [...inputs.ifP] } : {}) };
    this.applyLastInputs();
  }

  setWiring(wired: ReadonlySet<string>): void {
    this.wired = wired;
  }

  /** Pin ids with something wired to them, as last told by setWiring. */
  get wiredPins(): ReadonlySet<string> {
    return this.wired;
  }

  serialBaud(port: string): number | null {
    const index = port === PICO_SERIAL_UART0.id ? 0 : port === PICO_SERIAL_UART1.id ? 1 : -1;
    if (index < 0) return null;
    const uart = this.mcu.uart[index] as RPUARTPeripheral;
    if (!uart.enabled || !(uart.txEnabled || uart.rxEnabled) || !uart.baudDivider) return null;
    // The divider cannot hit most rates exactly (115200 becomes 115177): report the standard rate it stands for.
    const baud = uart.baudRate;
    return STANDARD_BAUDS.find((b) => Math.abs(baud - b) <= b * 0.01) ?? Math.round(baud);
  }

  sendSerial(port: string, bytes: readonly number[]): void {
    if (port !== PICO_SERIAL_USB.id && port !== PICO_SERIAL_UART0.id && port !== PICO_SERIAL_UART1.id) return;
    const q = (this.rx[port] ??= { bytes: [], busy: false });
    for (const b of bytes) q.bytes.push(b & 0xff);
    if (!q.busy) this.nextRx(port);
  }

  /** Bytes from sendSerial that have not reached the chip yet. */
  serialRxPending(port: string): number {
    return this.rx[port]?.bytes.length ?? 0;
  }

  // ---------------------------------------------------------------- build

  private parts(): { core: RP2040['core']; clock: Simulator['clock'] } {
    return { core: this.mcu.core, clock: this.sim.clock };
  }

  /** A fresh chip from the flash image, wired to this emulator. Pin state, queues and run state restart. */
  private build(): void {
    const sim = new Simulator();
    const mcu = sim.rp2040;
    this.sim = sim;
    this.mcu = mcu;
    this.attention = false;
    this.halted = false;
    this.resetPending = false;
    this.rx = {};
    this.logCounts.clear();
    mcu.logger = {
      debug: () => {},
      info: () => {},
      warn: (c, m) => this.log(`warn ${c}: ${m}`),
      error: (c, m) => this.log(`error ${c}: ${m}`),
    };
    mcu.loadBootrom(this.bootrom);
    mcu.flash.set(this.flashImage);
    // Start in the flash's boot stage 2, as the boot ROM does after a normal start.
    mcu.core.PC = 0x10000000;
    mcu.adc.channelValues[ADC_TEMP_CHANNEL] = temperatureCode(this.temperatureC);
    mcu.adc.channelValues[ADC_VSYS_CHANNEL] = adcCode(5 / 3);
    this.installGpio();
    this.installUsb();
    mcu.uart.forEach((uart, n) => this.installUart(uart, n));
    mcu.i2c.forEach((i2c, n) => this.installI2c(i2c, n));
    mcu.spi.forEach((spi, n) => this.installSpi(spi, n));
    this.installUnsupported();
    // The watchdog block (0x40058000) is not a field of RP2040: look it up by address.
    (mcu.peripherals[0x40058] as unknown as { onWatchdogTrigger: () => void }).onWatchdogTrigger = () => {
      this.resetPending = true;
      this.attention = true;
    };
    this.appliedInputs = PICO_IO.map(() => false);
    this.naturalInputs = PICO_IO.map(() => false);
    this.slaveLow = PICO_IO.map(() => false);
    this.installSoftI2c();
  }

  /** A watchdog reset (machine.reset()): a new chip, the cycle counter goes on, the pins are reported again. */
  private softReset(): void {
    const now = this.cycles;
    const inputs = this.lastInputs;
    // The new chip's clock starts at 0: counting continues from `now`.
    const drivesBefore = this.lastDrives;
    this.build();
    this.cycleBase = now;
    this.lastInputs = inputs;
    this.applyLastInputs();
    const drives = this.pinCodes.join('');
    if (drives !== drivesBefore) {
      this.lastDrives = drives;
      this.events.push({ cycle: now, drives });
    }
  }

  private log(key: string): void {
    // Distinct messages only (bounded), counted: a flood is one line.
    if (!this.logCounts.has(key) && this.logCounts.size >= 64) return;
    this.logCounts.set(key, (this.logCounts.get(key) ?? 0) + 1);
  }

  private warn(feature: PicoWarning['feature'], message: string): void {
    if (this.warned.has(feature)) return;
    const w: PicoWarning = { feature, message, cycle: this.cycles };
    this.warned.set(feature, w);
    // One visible line on the USB serial (the console), once.
    (this.serial[PICO_SERIAL_USB.id] ??= []).push(...new TextEncoder().encode(`\r\n[Gatehouse] ${message}\r\n`));
    this.onWarning?.(w);
  }

  // ----------------------------------------------------------------- pins

  private installGpio(): void {
    const { gpio } = this.mcu;
    this.pinCodes = PICO_IO.map((_, i) => CODES[gpio[i].value] ?? 'Z');
    PICO_IO.forEach((_, i) => {
      gpio[i].addListener((state) => this.onPinState(i, state));
    });
  }

  private onPinState(i: number, state: GPIOPinState): void {
    const code = CODES[state] ?? 'Z';
    if (this.idealBus(i)) {
      // A bus with device models but no pull-ups to see: released lines read high (see softi2c.ts).
      this.applyInput(i, state !== GPIOPinState.Low);
    } else if (!this.circuitDriven) {
      // No circuit yet: the pad decides (output level, pull-up / pull-down), see the top of the file.
      if (state === GPIOPinState.High || state === GPIOPinState.InputPullUp) this.applyInput(i, true);
      else if (state === GPIOPinState.Low || state === GPIOPinState.InputPullDown) this.applyInput(i, false);
    } else if (this.pinCodes[i] !== code && (code === 'P' || code === 'Z')) {
      // The pin became an input in the middle of a slice: what the circuit makes of it (the bridge's probes), not the level it had.
      const level = (code === 'P' ? this.lastInputs?.ifP : this.lastInputs?.ifZ)?.[i];
      if (level !== undefined) this.applyInput(i, level);
    }
    const soft = this.softI2c[i];
    if (soft) {
      const low = (n: number): boolean => (n === i ? state === GPIOPinState.Low : this.pinCodes[n] === 'L');
      soft.slave.update(low(soft.sda), low(soft.scl));
    }
    if (this.pinCodes[i] === code) return;
    this.pinCodes[i] = code;
    const drives = this.pinCodes.join('');
    this.lastDrives = drives;
    this.events.push({ cycle: this.cycles, drives });
  }

  /** The level the circuit (or the pad itself) puts on pin i; a bit-bang I2C device may pull it low on top. */
  private applyInput(i: number, level: boolean): void {
    this.naturalInputs[i] = level;
    this.driveInput(i);
  }

  private driveInput(i: number): void {
    const level = this.naturalInputs[i] === true && !this.slaveLow[i];
    if (this.appliedInputs[i] === level) return;
    this.appliedInputs[i] = level;
    this.mcu.gpio[i].setInputValue(level);
  }

  /**
   * Pin i is on a bit-banged I2C pair whose bus has device models and nothing wired to it in the circuit:
   * the bus is ideal, a released line reads high (like the AVR boards' unwired I2C). With wires on the pins
   * the circuit decides, so a bus without pull-ups does not work, as in hardware.
   */
  private idealBus(i: number): boolean {
    const soft = this.softI2c[i];
    if (!soft || this.i2c[(soft.sda >> 1) & 1].addresses().length === 0) return false;
    return !this.circuitDriven || !(this.wired.has(PICO_IO[soft.sda].id) || this.wired.has(PICO_IO[soft.scl].id));
  }

  private applyLastInputs(): void {
    const inputs = this.lastInputs;
    if (!inputs) return;
    PICO_IO.forEach((pin, i) => {
      this.applyInput(i, this.idealBus(i) ? this.pinCodes[i] !== 'L' : inputs.digital[i] === true);
      if (pin.analog) this.mcu.adc.channelValues[i - ADC_PINS[0]] = adcCode(inputs.analog[i] ?? 0);
    });
  }

  // ------------------------------------------------------------------ usb

  private installUsb(): void {
    const cdc = new USBCDC(this.mcu.usbCtrl);
    cdc.onSerialData = (data: Uint8Array) => {
      const out = (this.serial[PICO_SERIAL_USB.id] ??= []);
      for (const b of data) out.push(b);
    };
    this.cdc = cdc;
  }

  // ----------------------------------------------------------------- uart

  private installUart(uart: RPUARTPeripheral, n: number): void {
    const id = n === 0 ? PICO_SERIAL_UART0.id : PICO_SERIAL_UART1.id;
    uart.onByte = (b: number) => {
      (this.serial[id] ??= []).push(b & 0xff);
    };
    // rp2040js asserts the TX interrupt for ever ("TODO implement a proper FIFO for TX"); servicing it
    // starves the program (UART(...) never returns). Our TX never fills a FIFO: leave the TX interrupt off.
    const u = uart as unknown as { interruptStatus: number; interruptMask: number; irq: number };
    uart.checkInterrupts = () => {
      u.interruptStatus &= ~UARTTXINTR;
      this.mcu.setInterrupt(u.irq, !!(u.interruptStatus & u.interruptMask));
    };
  }

  /** Start the next queued byte of a serial input on its way (it takes one frame of the port's setup). */
  private nextRx(port: string): void {
    const q = this.rx[port];
    if (!q) return;
    const byte = q.bytes.shift();
    if (byte === undefined) {
      q.busy = false;
      return;
    }
    q.busy = true;
    const clock = this.sim.clock;
    if (port === PICO_SERIAL_USB.id) {
      // USB bulk transfers: up to 64 bytes per 1 ms frame.
      q.bytes.unshift(byte);
      const chunk = q.bytes.splice(0, USB_FRAME_BYTES);
      const alarm = clock.createAlarm(() => {
        for (const b of chunk) this.cdc.sendSerialByte(b);
        this.nextRx(port);
      });
      alarm.schedule(USB_FRAME_NS);
      return;
    }
    const uart = this.mcu.uart[port === PICO_SERIAL_UART0.id ? 0 : 1] as RPUARTPeripheral;
    const frameNs = uartFrameNs(uart, this.mcu.clkPeri);
    const alarm = clock.createAlarm(() => {
      // A receiver that is off, or a full FIFO, loses the byte.
      if (uart.enabled && uart.rxEnabled && frameNs > 0 && !(uart as unknown as { rxFIFO: { full: boolean } }).rxFIFO.full) uart.feedByte(byte);
      this.nextRx(port);
    });
    alarm.schedule(frameNs > 0 ? frameNs : NS_PER_CYCLE);
  }

  /**
   * Decoders for bit-banged I2C (zero-length probes, scan, SoftI2C) on the pin pairs of the two I2C blocks:
   * SDA gp(4k) / SCL gp(4k+1) belong to I2C0, SDA gp(4k+2) / SCL gp(4k+3) to I2C1.
   */
  private installSoftI2c(): void {
    this.softI2c = [];
    for (let sda = 0; sda + 1 < PICO_IO.length; sda += 2) {
      const scl = sda + 1;
      const slave = new SoftI2cSlave(this.i2c[(sda >> 1) & 1], (low) => {
        this.slaveLow[sda] = low;
        this.driveInput(sda);
      });
      this.softI2c[sda] = this.softI2c[scl] = { slave, sda, scl };
    }
  }

  // ------------------------------------------------------------------ i2c

  private installI2c(i2c: RPI2C, n: number): void {
    const bus = this.i2c[n];
    // Each bus operation completes after the time it takes on the wire (SCL at the programmed speed).
    const later = (bits: number, done: () => void): void => {
      const a = i2c as unknown as { sclLowPeriod: number; sclHighPeriod: number };
      const sclClocks = Math.max(1, (a.sclLowPeriod || 1) + (a.sclHighPeriod || 1));
      const ns = Math.max(NS_PER_CYCLE, (bits * sclClocks * 1e9) / (this.mcu.clkSys || PICO_CLOCK_HZ));
      const at = this.sim.clock.createAlarm(done);
      at.schedule(ns);
    };
    i2c.onStart = () => later(1, () => i2c.completeStart());
    // After an abort (NACK) rp2040js flushes the TX FIFO but never raises TX_EMPTY, which the pico-sdk waits
    // for before it looks at the abort: it timed out (ETIMEDOUT) instead of failing with EIO as on a real chip.
    const txEmpty = (): void => (i2c as unknown as { setInterrupts(mask: number): void }).setInterrupts(I2C_R_TX_EMPTY);
    i2c.onConnect = (address: number, mode: number) => {
      bus.start();
      const ack = bus.connect(address, mode === 1);
      later(9, () => {
        i2c.completeConnect(ack);
        if (!ack) txEmpty();
      });
    };
    i2c.onWriteByte = (value: number) => {
      const ack = bus.write(value);
      later(9, () => {
        i2c.completeWrite(ack);
        if (!ack) txEmpty();
      });
    };
    i2c.onReadByte = () => {
      const value = bus.read();
      later(9, () => i2c.completeRead(value));
    };
    i2c.onStop = () => {
      bus.stop();
      later(1, () => i2c.completeStop());
    };
  }

  // ------------------------------------------------------------------ spi

  private installSpi(spi: RPSPIPeripheral, n: number): void {
    const port = this.spi[n];
    spi.onTransmit = (value: number) => {
      const rx = port.transfer(value & 0xff);
      const cr0 = spi.readUint32(0x000);
      const prescale = spi.readUint32(0x010) & 0xff || 2;
      const bits = (cr0 & 0xf) + 1;
      const divisor = prescale * (1 + ((cr0 >> 8) & 0xff));
      const ns = Math.max(NS_PER_CYCLE, (bits * divisor * 1e9) / (this.mcu.clkPeri || PICO_CLOCK_HZ));
      this.sim.clock.createAlarm(() => spi.completeTransmit(rx)).schedule(ns);
    };
  }

  // ---------------------------------------------------------- unsupported

  /** PIO and the second core are not emulated faithfully: detect use, say so once, and keep the board from hanging or flooding. */
  private installUnsupported(): void {
    const mcu = this.mcu;
    // PIO: rp2040js drives it from setTimeout, ignoring emulated time: never let a state machine start.
    for (const pio of mcu.pio) {
      const p = pio as unknown as Mutable<{ writeUint32(offset: number, value: number): void }>;
      const write = p.writeUint32.bind(pio);
      p.writeUint32 = (offset: number, value: number) => {
        if (offset === PIO_CTRL && value & PIO_SM_ENABLE) {
          this.warn('pio', 'PIO (rp2.StateMachine) is not supported in this emulator: the state machine was not started.');
          value &= ~PIO_SM_ENABLE;
        }
        write(offset, value);
      };
    }
    // Second core: there is no core 1. MicroPython's _thread spins on the SIO FIFO for ever (and rp2040js
    // logs a line per read); stop the board at the first access instead.
    const sio = mcu.sio as unknown as Mutable<{ readUint32(offset: number): number; writeUint32(offset: number, value: number): void }>;
    const read = sio.readUint32.bind(mcu.sio);
    const write = sio.writeUint32.bind(mcu.sio);
    const stop = (): void => {
      this.warn('second-core', 'The second core (_thread) is not supported in this emulator: execution was stopped.');
      this.halted = true;
      this.attention = true;
    };
    sio.readUint32 = (offset: number) => {
      if (offset >= SIO_FIFO_FIRST && offset <= SIO_FIFO_LAST) {
        stop();
        return 0;
      }
      return read(offset);
    };
    sio.writeUint32 = (offset: number, value: number) => {
      if (offset >= SIO_FIFO_FIRST && offset <= SIO_FIFO_LAST) return stop();
      write(offset, value);
    };
  }
}

/** The time one received character takes on a UART's line, in ns (0 when the baud rate is not set up). */
function uartFrameNs(uart: RPUARTPeripheral, clkPeri: number): number {
  if (!uart.baudDivider || !clkPeri) return 0;
  const lcr = (uart as unknown as { lineCtrlRegister: number }).lineCtrlRegister;
  const bits = 1 + (uart.wordLength ?? 8) + (lcr & 0x02 ? 1 : 0) + (lcr & 0x08 ? 2 : 1);
  return Math.round((bits * 16 * uart.baudDivider * 1e9) / clkPeri);
}

function toWords(bytes: Uint8Array): Uint32Array {
  const words = new Uint32Array(Math.floor(bytes.length / 4));
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  for (let i = 0; i < words.length; i++) words[i] = v.getUint32(i * 4, true);
  return words;
}

/** The Pico as a BoardSpec (what the app lists): `create(flash)` takes a file system image (see buildLittleFs), or nothing. */
export function createPicoSpec(assets: PicoAssets): BoardSpec {
  return {
    flashBytes: PICO_FLASH_BYTES,
    io: PICO_IO,
    electrical: PICO_ELECTRICAL,
    serialPorts: PICO_SERIAL_PORTS,
    create: (flash) => new PicoEmulator({ ...assets, fsImage: flash.length > 0 ? flash : undefined }),
  };
}
