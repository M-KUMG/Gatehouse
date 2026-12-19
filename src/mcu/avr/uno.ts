// Arduino Uno: an ATmega328P at 16 MHz with Arduino pin numbering.
// Pin ids (stable, used in project files and wires):
//   d0..d7   = PD0..PD7   (d0 RX, d1 TX)
//   d8..d13  = PB0..PB5   (d13 also drives the on-board "L" LED)
//   a0..a5   = PC0..PC5   (ADC channels 0..5; also digital pins 14..19)
//   5v, 3v3  supply rails;  gnd, gnd2, gnd3 ground;  vin, aref unconnected inside
//
// Serial TX on d1: while UCSR0B.TXEN is set the USART drives d1 (idle high),
// and every byte written to UDR0 goes out as a cycle-exact UART frame.
//
// Serial RX: bytes from the console (sendSerial) wait in a queue and arrive
// one per frame time of the USART's current setup ((UBRR+1) * (U2X ? 8 : 16)
// * symbols per frame, CPU cycles), as if a host sent them back to back. At
// the end of each frame the receiver takes the byte when RXEN is set and the
// last byte was read (else it is lost, like on real hardware). d0's pin level
// is not decoded: d0 stays a plain port pin.
//
// I2C and SPI: the byte-level buses (i2c.ts, spi.ts) are put on the pins as
// electrical lines, each edge stamped with its CPU cycle (lineedges.ts):
// - TWI on (TWEN): a4 (SDA) and a5 (SCL) are open-drain. A line is either
//   pulled low ('L') or released ('Z'); it is never driven high, and the
//   port's internal pull-up on these pins is not applied while the TWI owns
//   them (at about 30 kohm it is outside the I2C rise-time limit, so a bus
//   needs external pull-ups here).
// - SPI master on (SPE and MSTR): d13 (SCK, idle level = CPOL) and d11 (MOSI)
//   are driven by the peripheral, d12 (MISO) is an input and d10 (SS) stays
//   a port pin.
// What the circuit shows is read back through setInputs: when a4 or a5 is
// wired (setWiring) the bus is electrical: a START only starts after SDA and
// SCL were seen high while released, so a bus without pull-ups hangs like
// the real TWI. With nothing wired to a4 and a5 the bus is ideal (the old
// behaviour: byte-level devices work, nothing is checked). With a wire on
// d11/d12/d13 d12 is left to the circuit (the synthetic MISO trace for the
// analyzer is only drawn on an unwired d12).

import { PinState, spiConfig, twiConfig, usart0Config, type AVRIOPort } from 'avr8js';
import type {
  BoardElectrical, BoardEmulator, BoardInputs, BoardSpec, DriveCode, IoPinDef, PinEvent, SerialPortDef, SliceResult,
} from '../board';
import { ATMEGA328P_FLASH_BYTES, Atmega328p } from './atmega328p';
import type { I2cBus } from './i2c';
import type { LineEdge, LineName } from './lineedges';
import type { IdleSkipMode, IdleSkipStats } from './idleskip';
import type { SpiPort } from './spi';

export const UNO_CLOCK_HZ = 16_000_000;

interface UnoPin extends IoPinDef {
  port: 'B' | 'C' | 'D';
  bit: number;
}

const digital = (n: number): UnoPin =>
  n < 8 ? { id: `d${n}`, analog: false, port: 'D', bit: n } : { id: `d${n}`, analog: false, port: 'B', bit: n - 8 };

/** The Uno's io pins in a fixed order (drive strings and inputs use it). */
export const UNO_IO: readonly UnoPin[] = [
  ...Array.from({ length: 14 }, (_, n) => digital(n)),
  ...Array.from({ length: 6 }, (_, n): UnoPin => ({ id: `a${n}`, analog: true, port: 'C', bit: n })),
];

/** ATmega328P pins at 5 V (datasheet figures, rounded). */
export const UNO_ELECTRICAL: BoardElectrical = {
  rails: { '5v': 5, '3v3': 3.3 },
  vcc: 5,
  outputOhms: 25,
  pullupOhms: 30_000,
  inputOhms: 1e8,
  highAbove: 3.0,
  lowBelow: 1.5,
};

/** The Uno's one serial port: USART0 on d0 (RX) / d1 (TX), also the USB link. */
export const UNO_SERIAL: SerialPortDef = { id: 'usart0', name: 'Serial (USART0)' };
export const UNO_SERIAL_PORTS: readonly SerialPortDef[] = [UNO_SERIAL];

const CODES: Record<PinState, DriveCode> = {
  [PinState.High]: 'H',
  [PinState.Low]: 'L',
  [PinState.Input]: 'Z',
  [PinState.InputPullUp]: 'P',
};

/** Index of d1 (PD1, TXD) in UNO_IO. */
const TX_INDEX = UNO_IO.findIndex((p) => p.id === 'd1');
/** Which pin each bus line comes out on (the hardware I2C and SPI pins of the ATmega328P). */
const LINE_INDEX: Record<LineName, number> = {
  sda: UNO_IO.findIndex((p) => p.id === 'a4'),
  scl: UNO_IO.findIndex((p) => p.id === 'a5'),
  sck: UNO_IO.findIndex((p) => p.id === 'd13'),
  mosi: UNO_IO.findIndex((p) => p.id === 'd11'),
  miso: UNO_IO.findIndex((p) => p.id === 'd12'),
};
const TWCR_TWEN = 0x04;
const SPCR_SPE = 0x40;
const SPCR_MSTR = 0x10;
const SPCR_CPOL = 0x08;
const BUS_LINES: readonly LineName[] = ['sda', 'scl', 'sck', 'mosi', 'miso'];
const UCSRA_U2X = 0x02;
const UCSRA_RXC = 0x80;
const UCSRB_TXB8 = 0x01;

/** A scheduled change of the TX line; `end` marks the end of a frame. */
interface TxEdge {
  cycle: number;
  high: boolean;
  end?: true;
}

export class UnoEmulator implements BoardEmulator {
  readonly clockHz: number;
  readonly io = UNO_IO;
  readonly electrical = UNO_ELECTRICAL;
  private readonly chip: Atmega328p;
  private ports: Record<UnoPin['port'], AVRIOPort>;
  private lastDrives: string;
  private events: PinEvent[] = [];
  private serial: number[] = [];
  private inputs: boolean[] = [];
  private lastInputs: BoardInputs | null = null;
  /** Drive codes from the ports alone (PORTx/DDRx), as of the last port change. */
  private lastPortDrives: string;
  /** UCSR0B.TXEN as of the last port/USART change. */
  private txEnabled = false;
  /** TX line level (idle high). */
  private txHigh = true;
  /** Line changes of frames already started, in cycle order; applied once the CPU reaches them. */
  private txQueue: TxEdge[] = [];
  /** Cycle at which the last scheduled frame ends (the line is free from then on). */
  private txFreeAt = 0;
  /** I2C / SPI line changes not applied yet, in cycle order, and the levels the bus operations hold on their pins now. */
  private lineQueue: LineEdge[] = [];
  private lineLevels = new Map<LineName, boolean>();
  /** Bytes from sendSerial not on the line yet. */
  private rxQueue: number[] = [];
  /** A received frame is on the line (its end is a clock event of the CPU). */
  private rxOnLine = false;
  /** SPI pins are wired in the circuit: d12 is a real input, no synthetic MISO trace. */
  private spiElectrical = false;
  /** TWEN as of the last port / bus config change. */
  private twiOn = false;

  /**
   * `flash` is the program memory image (see parseIntelHex). Starts from
   * reset. `idleSkip` (default 'spin'): skip idle loops, see idleskip.ts;
   * 'off' executes every instruction. `clockHz` (default 16 MHz): how fast
   * the chip runs; timers, serial, I2C and SPI follow it.
   */
  constructor(flash: Uint8Array, options: { idleSkip?: IdleSkipMode; clockHz?: number } = {}) {
    this.clockHz = options.clockHz ?? UNO_CLOCK_HZ;
    this.chip = new Atmega328p(flash, this.clockHz, options.idleSkip ?? 'spin');
    this.ports = this.wire();
    this.lastPortDrives = this.portDrives();
    this.lastDrives = this.drives();
    this.chip.onReset = this.onReset;
  }

  /**
   * I2C devices (a4 SDA / a5 SCL), byte level: attach/detach models by
   * 7-bit address. Whether the bus works is up to the circuit (see the top of the file).
   */
  get i2c(): I2cBus {
    return this.chip.i2c;
  }

  /** SPI (d11 MOSI / d12 MISO / d13 SCK), byte level: set a handler (see spi.ts). */
  get spi(): SpiPort {
    return this.chip.spi;
  }

  /**
   * Which pins have something wired to them (pin ids of the board, from
   * the circuit). Wiring a4 or a5 makes the I2C bus electrical (see the top
   * of the file), wiring d11/d12/d13 makes d12 a plain input.
   */
  setWiring(wired: ReadonlySet<string>): void {
    const lines = this.chip.i2cLines;
    const electrical = wired.has('a4') || wired.has('a5');
    if (electrical && !lines.electrical) {
      // Not seen yet: the circuit reports the released levels with the next setInputs.
      lines.sda = false;
      lines.scl = false;
    }
    lines.electrical = electrical;
    this.spiElectrical = wired.has('d11') || wired.has('d12') || wired.has('d13');
    this.onPortChange();
    this.chip.retryI2c();
  }

  /** An I2C START is waiting because SDA or SCL does not read high when released (a bus without pull-ups). */
  get i2cStuck(): boolean {
    return this.chip.i2cStuck;
  }

  /** Watchdog resets since the emulator was created. */
  get watchdogResets(): number {
    return this.chip.resets;
  }

  get cycles(): number {
    return this.chip.cycles;
  }

  get idleSkip(): IdleSkipMode {
    return this.chip.idleSkip;
  }

  setIdleSkip(mode: IdleSkipMode): void {
    this.chip.idleSkip = mode;
  }

  /** Idle-skip counters since the emulator was created. */
  get idleSkipStats(): IdleSkipStats {
    return this.chip.idleSkipStats;
  }

  /** Current drive codes (between run() calls every TX change up to now has been applied). */
  drives(): string {
    return this.compose(this.portDrives());
  }

  run(cycles: number): SliceResult {
    const start = this.chip.cycles;
    const drives = this.lastDrives;
    this.chip.run(cycles);
    const end = this.chip.cycles;
    // TX bits that began by the end of the slice; later ones carry over to the next slice.
    this.flushLines(end);
    const serial = this.serial.length > 0 ? { [UNO_SERIAL.id]: this.serial } : {};
    const result: SliceResult = { start, end, drives, events: this.events, serial };
    this.events = [];
    this.serial = [];
    return result;
  }

  setInputs(inputs: BoardInputs): void {
    // A line that is released now shows what the circuit makes of it (pull-up or not); one the chip pulls low tells nothing.
    // Only while the TWI owns the pins (before that the port's pull-up may be what pulls them up).
    const lines = this.chip.i2cLines;
    if (!this.twiOn) {
      // nothing to learn about the bus yet
    } else if (this.lastDrives[LINE_INDEX.sda] !== 'L') lines.sda = inputs.digital[LINE_INDEX.sda] === true;
    if (this.twiOn && this.lastDrives[LINE_INDEX.scl] !== 'L') lines.scl = inputs.digital[LINE_INDEX.scl] === true;
    UNO_IO.forEach((pin, i) => {
      const level = inputs.digital[i] === true;
      if (this.inputs[i] !== level) this.ports[pin.port].setPin(pin.bit, level);
      if (pin.analog) this.chip.adc.channelValues[pin.bit] = Math.min(5, Math.max(0, inputs.analog[i] ?? 0));
    });
    this.inputs = [...inputs.digital];
    this.lastInputs = { digital: [...inputs.digital], analog: [...inputs.analog], ...(inputs.ifZ ? { ifZ: [...inputs.ifZ] } : {}), ...(inputs.ifP ? { ifP: [...inputs.ifP] } : {}) };
    this.chip.retryI2c();
  }

  serialBaud(port: string): number | null {
    const usart = this.chip.usart;
    if (port !== UNO_SERIAL.id || !(usart.txEnable || usart.rxEnable)) return null;
    return usart.baudRate;
  }

  sendSerial(port: string, bytes: readonly number[]): void {
    if (port !== UNO_SERIAL.id) return;
    for (const b of bytes) this.rxQueue.push(b & 0xff);
    if (!this.rxOnLine) this.nextRxFrame();
  }

  /** Bytes from sendSerial still waiting (the one on the line not counted). */
  get serialRxPending(): number {
    return this.rxQueue.length;
  }

  /**
   * Put the next queued byte on the RX line: it takes one frame at the
   * USART's setup as of now. At the stop bit the receiver latches it, if it
   * is enabled and its data register is free (avr8js has one receive
   * register, not the chip's 2-byte FIFO; an unread byte is not
   * overwritten, the new one is lost as on a data overrun).
   */
  private nextRxFrame = (): void => {
    const byte = this.rxQueue.shift();
    if (byte === undefined) {
      this.rxOnLine = false;
      return;
    }
    this.rxOnLine = true;
    const { cpu, usart } = this.chip;
    cpu.addClockEvent(() => {
      const unread = (cpu.data[usart0Config.UCSRA] & UCSRA_RXC) !== 0;
      if (usart.rxEnable && !usart.rxBusy && !unread) usart.writeByte(byte, true);
      this.nextRxFrame();
    }, this.frameCycles());
  };

  private portDrives(): string {
    let s = '';
    for (const pin of UNO_IO) s += CODES[this.ports[pin.port].pinState(pin.bit)];
    return s;
  }

  /**
   * Port drive codes with d1 taken over by the transmitter: while TXEN is
   * set, and after TXEN is cleared until the frames already started are out
   * (datasheet: disabling waits for ongoing and pending transmissions).
   */
  private compose(portDrives: string): string {
    let drives = portDrives;
    if (this.txEnabled || this.txQueue.length > 0) {
      drives = drives.slice(0, TX_INDEX) + (this.txHigh ? 'H' : 'L') + drives.slice(TX_INDEX + 1);
    }
    // Bus lines owned by a peripheral (see the top of the file).
    for (const line of BUS_LINES) {
      const code = this.busCode(line);
      if (code === null) continue;
      const at = LINE_INDEX[line];
      drives = drives.slice(0, at) + code + drives.slice(at + 1);
    }
    return drives;
  }

  /** Record the pins as they are now, stamped `cycle`, if they changed. */
  private emit(cycle: number): void {
    const drives = this.compose(this.lastPortDrives);
    if (drives === this.lastDrives) return;
    this.lastDrives = drives;
    this.events.push({ cycle, drives });
  }

  /**
   * Apply the line changes up to and including `cycle`, each at its own cycle and in cycle order: the
   * transmitter's TX line (d1) and the I2C / SPI lines the bus operations put on their pins.
   */
  private flushLines(cycle: number): void {
    for (;;) {
      const tx = this.txQueue[0];
      const line = this.lineQueue[0];
      if (tx !== undefined && tx.cycle <= cycle && (line === undefined || tx.cycle <= line.cycle)) {
        // Taken off the queue before the edge is emitted, so the end of the last frame hands d1
        // back to the port when TXEN is already off.
        this.txQueue.shift();
        this.txHigh = tx.high;
        this.emit(tx.cycle);
      } else if (line !== undefined && line.cycle <= cycle) {
        this.lineQueue.shift();
        if (line.high === null) this.lineLevels.delete(line.line);
        else this.lineLevels.set(line.line, line.high);
        this.emit(line.cycle);
      } else {
        return;
      }
    }
  }

  /** Edges of an I2C / SPI bus operation (from the chip): queued by cycle, those that are due applied now. */
  private onLineEdges = (edges: LineEdge[]): void => {
    for (const e of edges) {
      let i = this.lineQueue.length;
      while (i > 0 && this.lineQueue[i - 1].cycle > e.cycle) i--;
      this.lineQueue.splice(i, 0, e);
    }
    this.flushLines(this.chip.cycles);
  };

  /**
   * The drive code a peripheral puts on a bus pin, or null while the pin belongs to the port: SDA / SCL
   * open-drain while TWEN is set, SCK / MOSI driven while SPE and MSTR are set, MISO (d12) only as the
   * analyzer's synthetic trace on an unwired pin.
   */
  private busCode(line: LineName): string | null {
    const data = this.chip.cpu.data;
    const level = this.lineLevels.get(line);
    if (line === 'sda' || line === 'scl') {
      if ((data[twiConfig.TWCR] & TWCR_TWEN) === 0) return null;
      return level === false ? 'L' : 'Z';
    }
    if (line === 'miso') {
      if (this.spiElectrical || level === undefined) return null;
      return level ? 'H' : 'L';
    }
    const spcr = data[spiConfig.SPCR];
    if ((spcr & SPCR_SPE) === 0 || (spcr & SPCR_MSTR) === 0) return null;
    if (level === undefined) {
      // No byte sent yet: an output pin keeps what the port says (a change of CPOL is not an edge of a transfer),
      // the peripheral takes over a pin the port left as an input (SCK at its idle level, MOSI low).
      const code = this.lastPortDrives[LINE_INDEX[line]];
      if (code === 'H' || code === 'L') return code;
      return line === 'sck' && (spcr & SPCR_CPOL) !== 0 ? 'H' : 'L';
    }
    return level ? 'H' : 'L';
  }

  /** One bit on the line, the figure avr8js uses for UDRE/TXC: (UBRR + 1) * (U2X ? 8 : 16) cycles. */
  private txBitCycles(): number {
    const data = this.chip.cpu.data;
    const ubrr = (data[usart0Config.UBRRH] << 8) | data[usart0Config.UBRRL];
    return (ubrr + 1) * (data[usart0Config.UCSRA] & UCSRA_U2X ? 8 : 16);
  }

  /** One whole frame at the current setup: start bit, data bits, parity, stop bit(s). */
  private frameCycles(): number {
    const usart = this.chip.usart;
    return this.txBitCycles() * (1 + usart.bitsPerChar + (usart.parityEnabled ? 1 : 0) + usart.stopBits);
  }

  /**
   * A byte was written to UDR0 (avr8js calls this at the cycle of the
   * write): schedule its frame on the TX line, start bit low, data bits LSB
   * first, optional parity, stop bit(s) high. It starts now or, while an
   * earlier frame is still going out, straight after it.
   */
  private onTxByte = (byte: number): void => {
    this.serial.push(byte);
    const usart = this.chip.usart;
    if (!usart.txEnable) return;
    const now = this.chip.cycles;
    this.flushLines(now);
    const bits = usart.bitsPerChar;
    const ninth = (this.chip.cpu.data[usart0Config.UCSRB] & UCSRB_TXB8) << 8;
    const data = bits === 9 ? (byte & 0xff) | ninth : byte & ((1 << bits) - 1);
    const levels = [false];
    let ones = 0;
    for (let i = 0; i < bits; i++) {
      const bit = ((data >> i) & 1) === 1;
      if (bit) ones++;
      levels.push(bit);
    }
    if (usart.parityEnabled) levels.push((ones % 2 === 1) !== usart.parityOdd);
    for (let i = 0; i < usart.stopBits; i++) levels.push(true);
    const bitCycles = this.txBitCycles();
    let t = Math.max(now, this.txFreeAt);
    let high = true; // the line is high before a frame (idle, or the last stop bit)
    for (const level of levels) {
      if (level !== high) this.txQueue.push({ cycle: t, high: (high = level) });
      t += bitCycles;
    }
    this.txQueue.push({ cycle: t, high: true, end: true });
    this.txFreeAt = t;
    this.flushLines(now); // a start bit at `now` shows at once
  };

  /** Listen to the chip's current ports and USART. */
  private wire(): Record<UnoPin['port'], AVRIOPort> {
    const chip = this.chip;
    for (const port of [chip.portB, chip.portC, chip.portD]) port.addListener(this.onPortChange);
    chip.usart.onByteTransmit = this.onTxByte;
    chip.onLineEdges = this.onLineEdges;
    chip.onBusConfig = this.onPortChange;
    // TXEN changes come through here (baud/frame changes too, harmless).
    chip.usart.onConfigurationChange = this.onPortChange;
    return { B: chip.portB, C: chip.portC, D: chip.portD };
  }

  /** A watchdog reset rebuilt the chip: listen to the new parts, feed them the last inputs, report the pins. */
  private onReset = (): void => {
    // The old transmitter ran until now; the new one starts idle and disabled.
    this.flushLines(this.chip.cycles);
    this.txQueue = [];
    this.lineQueue = [];
    this.lineLevels.clear();
    this.txHigh = true;
    this.txFreeAt = this.chip.cycles;
    // The received frame's clock event went with the old CPU; queued bytes are dropped.
    this.rxQueue = [];
    this.rxOnLine = false;
    this.ports = this.wire();
    this.inputs = [];
    if (this.lastInputs) this.setInputs(this.lastInputs);
    this.onPortChange();
  };

  /** Pins the program just turned into inputs (or switched to / from the pull-up) read what the circuit makes of them now (BoardInputs.ifZ / ifP). */
  private releasePins(before: string, after: string): void {
    const probes = this.lastInputs;
    if (!probes) return;
    UNO_IO.forEach((pin, i) => {
      const code = after[i];
      if (code === before[i] || (code !== 'P' && code !== 'Z')) return;
      const level = (code === 'P' ? probes.ifP : probes.ifZ)?.[i];
      if (level === undefined || this.inputs[i] === level) return;
      this.ports[pin.port].setPin(pin.bit, level);
      this.inputs[i] = level;
    });
  }

  private onPortChange = (): void => {
    const now = this.chip.cycles;
    // TX changes before this moment happened with the old setup.
    this.flushLines(now);
    const before = this.lastPortDrives;
    this.lastPortDrives = this.portDrives();
    this.releasePins(before, this.lastPortDrives);
    this.txEnabled = this.chip.usart.txEnable;
    const twiOn = (this.chip.cpu.data[twiConfig.TWCR] & TWCR_TWEN) !== 0;
    if (twiOn !== this.twiOn) {
      this.twiOn = twiOn;
      // The levels seen before the TWI took the pins say nothing about the bus (the port's pull-up may have been what held them up).
      // The released lines read what the bridge's probe says (pull-ups off); without one, wait for the circuit's next report.
      const probe = this.lastInputs?.ifZ;
      this.chip.i2cLines.sda = twiOn && probe?.[LINE_INDEX.sda] === true;
      this.chip.i2cLines.scl = twiOn && probe?.[LINE_INDEX.scl] === true;
      if (twiOn) this.chip.retryI2c();
    }
    this.emit(now);
  };
}

export const UNO_SPEC: BoardSpec = {
  flashBytes: ATMEGA328P_FLASH_BYTES,
  io: UNO_IO,
  electrical: UNO_ELECTRICAL,
  serialPorts: UNO_SERIAL_PORTS,
  create: (flash, options) => new UnoEmulator(flash, { clockHz: options?.clockHz }),
};

/**
 * Arduino Nano: the same ATmega328P at 16 MHz, same serial port and the same
 * pin ids as far as they exist (d0..d13, a0..a5), so it reuses the Uno's
 * emulator, io list and electrical model unchanged. A6/A7 are left out: the
 * compiler pack has no "eightanaloginputs" variant and the bridge only knows
 * port pins.
 */
export const NANO_SPEC: BoardSpec = { ...UNO_SPEC };
