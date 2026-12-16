// Bus chips: an I2C EEPROM (24C02 ... 24LC256, model kind 'eeprom24') and the
// 74HC595 shift register (model kind 'shift595'). Two halves:
//
// 1. The logic (Eeprom24, Shift595): plain classes, no DOM, no solver. They
//    know nothing about time except what they are told: the EEPROM gets a
//    clock callback (simulated seconds, from the bridge), the shift register
//    gets its input levels in the order the board's pin events happen, so its
//    edges are cycle-ordered (see busbridge.ts for how they are fed).
// 2. The electrical side for the solver: before every solve `expandBusChips`
//    replaces each chip by one junction node per pin plus plain resistors
//    (input loads, supply current, and for the shift register one resistor per
//    output to VCC or GND, like the half-bridge driver's switched resistors),
//    and `chipResults` puts the chip's own result back (pins, volts against
//    its GND pin). So the outputs of a 74HC595 are real driven pins: they
//    swing to the VCC net, source and sink current through 50 ohm, and are
//    high impedance with OE high or without supply.
//
// Not modelled: propagation delay, rise times, the 3-state leakage, setup and
// hold times, the 74HC595's maximum clock rate, EEPROM wear and the 24Cxx's
// 400 kHz limit (the bus master sets the speed).

import type { I2cDevice } from '../mcu/avr/i2c';
import type { ComponentModel, PartResult, SimInput, SimResult } from './types';

export type EepromModel = Extract<ComponentModel, { kind: 'eeprom24' }>;
export type ShiftModel = Extract<ComponentModel, { kind: 'shift595' }>;

/** DIP-8 order of the 24Cxx: pins 1..8. */
export const EEPROM_PINS = ['a0', 'a1', 'a2', 'gnd', 'sda', 'scl', 'wp', 'vcc'] as const;
/** DIP-16 order of the 74HC595: pins 1..16. */
export const SHIFT595_PINS = ['qb', 'qc', 'qd', 'qe', 'qf', 'qg', 'qh', 'gnd', 'qhs', 'srclr', 'srclk', 'rclk', 'oe', 'ser', 'qa', 'vcc'] as const;
/** The outputs in the order of the drive string: QA..QH, then QH' (the serial out). */
export const SHIFT_OUTPUTS = ['qa', 'qb', 'qc', 'qd', 'qe', 'qf', 'qg', 'qh', 'qhs'] as const;
export const SHIFT_INPUTS = ['ser', 'srclk', 'rclk', 'oe', 'srclr'] as const;
export type ShiftInput = (typeof SHIFT_INPUTS)[number];
export type ShiftLevels = Record<ShiftInput, boolean>;

// Electrical numbers (typical datasheet values).
export const BUS_INPUT_OHMS = 10e6;
export const BUS_SUPPLY_OHMS = 5e6;
export const EEPROM_STRAP_OHMS = 5e6;
export const SHIFT_OUT_OHMS = 50;
export const SHIFT_Z_OHMS = 100e6;
/** Below this supply (volts across VCC-GND) a chip does nothing and drives nothing. */
export const BUS_MIN_VCC = 1.8;
/** Logic thresholds as a fraction of the chip's own supply. */
export const BUS_HIGH_FRACTION = 0.6;
export const BUS_LOW_FRACTION = 0.4;
/** Internal write cycle of the EEPROM, simulated seconds (24C02: 5 ms max). */
export const EEPROM_WRITE_SECONDS = 0.005;
export const SHIFT_OFF = 'ZZZZZZZZZ';

// ------------------------------------------------------------------ EEPROM

export const EEPROM_KBIT_CHOICES: readonly number[] = [2, 4, 8, 16, 32, 64, 128, 256];
export const EEPROM_DEFAULT_KBIT = 2;
export const EEPROM_PATTERNS: readonly string[] = ['Blank (all FF)', 'Zeros', 'Counting up'];
export const EEPROM_MAX_DATA_HEX = 65536;

export interface EepromGeometry {
  bytes: number;
  /** Word address bytes after the control byte: 1 up to 24C16, 2 above. */
  addrBytes: 1 | 2;
  /** Address bits that live in the control byte instead of A2..A0 (24C04: 1, 24C08: 2, 24C16: 3). */
  blockBits: number;
  pageBytes: number;
}

export function eepromGeometry(kbit: number): EepromGeometry {
  const bytes = Math.max(1, Math.round(kbit)) * 128;
  const pageBytes = bytes <= 256 ? 8 : bytes <= 2048 ? 16 : bytes <= 8192 ? 32 : bytes <= 32768 ? 64 : 128;
  const blockBits = bytes <= 256 ? 0 : bytes === 512 ? 1 : bytes === 1024 ? 2 : bytes === 2048 ? 3 : 0;
  return { bytes, addrBytes: bytes > 2048 ? 2 : 1, blockBits, pageBytes };
}

/** The power-on contents of an EEPROM model: the pattern, then the saved bytes (hex text) over it from address 0. */
export function eepromImage(m: { kbit: number; pattern?: string; data?: string }): Uint8Array {
  const { bytes } = eepromGeometry(m.kbit);
  const mem = new Uint8Array(bytes);
  if (m.pattern === 'Zeros') mem.fill(0);
  else if (m.pattern === 'Counting up') for (let i = 0; i < bytes; i++) mem[i] = i & 0xff;
  else mem.fill(0xff);
  const hex = m.data ?? '';
  for (let i = 0; i < bytes && 2 * i + 1 < hex.length; i++) {
    const v = parseInt(hex.slice(2 * i, 2 * i + 2), 16);
    if (Number.isFinite(v)) mem[i] = v;
  }
  return mem;
}

export function isHexData(s: string): boolean {
  return s.length % 2 === 0 && s.length <= EEPROM_MAX_DATA_HEX && /^[0-9a-fA-F]*$/.test(s);
}

/** One I2C address of an EEPROM: the control byte's block bits select the 256-byte block of the small parts. */
class EepromPort implements I2cDevice {
  constructor(readonly address: number, private readonly chip: Eeprom24, private readonly block: number) {}
  start(read: boolean): void {
    this.chip.begin(this.block, read);
  }
  write(byte: number): boolean {
    return this.chip.write(byte);
  }
  read(): number {
    return this.chip.read();
  }
  stop(): void {
    this.chip.end();
  }
}

/** A 24Cxx: page write at STOP, a write cycle that does not answer, sequential and random read, WP. */
export class Eeprom24 {
  readonly geometry: EepromGeometry;
  readonly mem: Uint8Array;
  /** Write protect pin high: data bytes are NACKed. */
  writeProtect = false;
  pointer = 0;
  writes = 0;
  reads = 0;
  lastAddress = 0;
  /** Simulated time until which the internal write cycle runs (no ACK). */
  busyUntil = -1;
  /** Told when a write cycle starts (the bridge takes the chip off the bus). */
  onBusy: (() => void) | null = null;
  private wordLeft = 0;
  private wordHigh = 0;
  private pending: number[] = [];
  private pendingStart = 0;
  private reading = false;

  constructor(readonly kbit: number, image: Uint8Array | null, private readonly now: () => number) {
    this.geometry = eepromGeometry(kbit);
    this.mem = image && image.length === this.geometry.bytes ? image.slice() : eepromImage({ kbit });
  }

  /** The ports to attach for the address pins `abits` (A2 A1 A0 as a number 0..7). */
  ports(abits: number): I2cDevice[] {
    const { blockBits } = this.geometry;
    const base = 0x50 | (abits & ~((1 << blockBits) - 1) & 7);
    const out: I2cDevice[] = [];
    for (let b = 0; b < 1 << blockBits; b++) out.push(new EepromPort(base | b, this, b));
    return out;
  }

  busy(): boolean {
    return this.now() < this.busyUntil - 1e-9;
  }

  begin(block: number, read: boolean): void {
    this.pending = [];
    this.reading = read;
    const g = this.geometry;
    if (g.blockBits > 0) this.pointer = ((block << 8) | (this.pointer & 0xff)) % g.bytes;
    if (!read) {
      this.wordLeft = g.addrBytes;
      this.wordHigh = block;
    }
  }

  write(byte: number): boolean {
    const g = this.geometry;
    if (this.wordLeft > 0) {
      if (g.addrBytes === 2) {
        this.pointer = this.wordLeft === 2 ? ((byte << 8) | (this.pointer & 0xff)) % g.bytes : ((this.pointer & 0xff00) | byte) % g.bytes;
      } else {
        this.pointer = ((this.wordHigh << 8) | byte) % g.bytes;
      }
      this.wordLeft--;
      return true;
    }
    if (this.writeProtect) return false;
    if (this.pending.length === 0) this.pendingStart = this.pointer;
    this.pending.push(byte & 0xff);
    return true;
  }

  read(): number {
    const v = this.mem[this.pointer];
    this.lastAddress = this.pointer;
    this.pointer = (this.pointer + 1) % this.geometry.bytes;
    this.reads++;
    return v;
  }

  /** STOP: a write with data bytes goes into the page (wrapping inside it) and starts the write cycle. */
  end(): void {
    const data = this.pending;
    this.pending = [];
    if (this.reading || data.length === 0) return;
    const { pageBytes, bytes } = this.geometry;
    const page = this.pendingStart - (this.pendingStart % pageBytes);
    const offset = this.pendingStart % pageBytes;
    data.forEach((b, i) => {
      const at = (page + ((offset + i) % pageBytes)) % bytes;
      this.mem[at] = b;
      this.lastAddress = at;
    });
    this.writes += data.length;
    this.pointer = (page + ((offset + data.length) % pageBytes)) % bytes;
    this.busyUntil = this.now() + EEPROM_WRITE_SECONDS;
    this.onBusy?.();
  }

  /** Power was removed or the circuit reset: an unfinished transfer is forgotten, the contents stay. */
  powerCycle(): void {
    this.pending = [];
    this.wordLeft = 0;
    this.busyUntil = -1;
  }
}

// ------------------------------------------------------------ shift register

/** A 74HC595: 8-bit shift register (SRCLK rising), storage register (RCLK rising), 3-state outputs (OE low = on), SRCLR low clears the shift register. */
export class Shift595 {
  /** Shift register: stage A is bit 0, stage H bit 7 (QH' is stage H). */
  shift = 0;
  /** Storage register: what QA..QH show. */
  store = 0;
  powered = false;
  private levels: ShiftLevels = { ser: false, srclk: false, rclk: false, oe: true, srclr: true };

  /** Set the levels without seeing an edge (the first look at the circuit). */
  init(levels: ShiftLevels): void {
    this.levels = { ...levels };
  }

  /** Power up (registers cleared, the power-on state is undefined on the real chip) or down. */
  setPowered(on: boolean): void {
    if (on === this.powered) return;
    this.powered = on;
    this.shift = 0;
    this.store = 0;
  }

  /** The inputs now. Edges against the last call: RCLK rising stores what the shift register held just before a SRCLK edge at the same moment. */
  set(next: ShiftLevels): void {
    const was = this.levels;
    this.levels = { ...next };
    if (!this.powered) return;
    if (!next.srclr) this.shift = 0; // asynchronous clear, dominates the clock
    if (!was.rclk && next.rclk) this.store = this.shift;
    if (!was.srclk && next.srclk && next.srclr) this.shift = ((this.shift << 1) | (next.ser ? 1 : 0)) & 0xff;
  }

  /** QA..QH and QH' as 'H', 'L' or 'Z' (OE high or no supply: the outputs are off). */
  outputs(): string {
    if (!this.powered) return SHIFT_OFF;
    let s = '';
    for (let i = 0; i < 8; i++) s += this.levels.oe ? 'Z' : (this.store >> i) & 1 ? 'H' : 'L';
    return s + (this.shift & 0x80 ? 'H' : 'L');
  }
}

// ------------------------------------------------------------ solver side

/** Id of helper part `k` of chip `id` (negative, clear of the other expansions' ids). */
export const chipHelperId = (id: number, k: number): number => -(2_000_000 + id * 40 + k);

type Branch = readonly [string, string, number];

/** The chip's internal resistors: [pin a, pin b, ohms]. */
function branches(m: EepromModel | ShiftModel): Branch[] {
  if (m.kind === 'eeprom24') {
    return [
      ['sda', 'gnd', BUS_INPUT_OHMS], ['scl', 'gnd', BUS_INPUT_OHMS], ['vcc', 'gnd', BUS_SUPPLY_OHMS],
      ['wp', 'gnd', EEPROM_STRAP_OHMS], ['a0', 'gnd', EEPROM_STRAP_OHMS], ['a1', 'gnd', EEPROM_STRAP_OHMS], ['a2', 'gnd', EEPROM_STRAP_OHMS],
    ];
  }
  const out: Branch[] = SHIFT_INPUTS.map((p) => [p, 'gnd', BUS_INPUT_OHMS] as Branch);
  out.push(['vcc', 'gnd', BUS_SUPPLY_OHMS]);
  SHIFT_OUTPUTS.forEach((pin, i) => {
    const drive = m.q[i] ?? 'Z';
    if (drive === 'H') out.push([pin, 'vcc', SHIFT_OUT_OHMS]);
    else if (drive === 'L') out.push([pin, 'gnd', SHIFT_OUT_OHMS]);
    else out.push([pin, 'gnd', SHIFT_Z_OHMS]);
  });
  return out;
}

/** Pins of a chip model. */
export function chipPins(m: EepromModel | ShiftModel): readonly string[] {
  return m.kind === 'eeprom24' ? EEPROM_PINS : SHIFT595_PINS;
}

export interface ChipExpansion {
  id: number;
  model: EepromModel | ShiftModel;
  /** Ids of the resistors, in `branches` order. */
  resistors: number[];
}

const isChip = (m: ComponentModel): m is EepromModel | ShiftModel => m.kind === 'eeprom24' || m.kind === 'shift595';

/** Replace every bus chip by junction nodes (one per pin) and its resistors; links are redirected to the nodes. */
export function expandBusChips(input: SimInput): { input: SimInput; chips: ChipExpansion[] } {
  if (!input.components.some((c) => isChip(c.model))) return { input, chips: [] };
  const components: SimInput['components'] = [];
  const links: SimInput['links'] = [];
  const chips: ChipExpansion[] = [];
  const pinIndex = new Map<number, readonly string[]>();
  for (const c of input.components) {
    if (!isChip(c.model)) {
      components.push(c);
      continue;
    }
    const pins = chipPins(c.model);
    pinIndex.set(c.id, pins);
    pins.forEach((_, k) => components.push({ id: chipHelperId(c.id, k), model: { kind: 'node' } }));
    const resistors: number[] = [];
    branches(c.model).forEach(([a, b, ohms], j) => {
      const id = chipHelperId(c.id, 20 + j);
      resistors.push(id);
      components.push({ id, model: { kind: 'resistor', ohms } });
      links.push([{ part: id, pin: 'a' }, { part: chipHelperId(c.id, pins.indexOf(a)), pin: 'n' }]);
      links.push([{ part: id, pin: 'b' }, { part: chipHelperId(c.id, pins.indexOf(b)), pin: 'n' }]);
    });
    chips.push({ id: c.id, model: c.model, resistors });
  }
  const rename = (t: { part: number; pin: string }): { part: number; pin: string } => {
    const pins = pinIndex.get(t.part);
    const k = pins ? pins.indexOf(t.pin) : -1;
    return k >= 0 ? { part: chipHelperId(t.part, k), pin: 'n' } : t;
  };
  for (const [a, b] of input.links) links.push([rename(a), rename(b)]);
  return { input: { ...input, components, links }, chips };
}

/** Put each chip's own result back: voltage = VCC - GND, current into VCC, pins, volts against GND, helper entries removed. */
export function chipResults(result: SimResult, chips: readonly ChipExpansion[]): void {
  for (const chip of chips) {
    const pins = chipPins(chip.model);
    const netOf = (pin: string): number => result.nets[`${chipHelperId(chip.id, pins.indexOf(pin))}:n`] ?? 0;
    const volt = (n: number): number => result.voltages[n] ?? 0;
    const gnd = volt(netOf('gnd'));
    const volts: Record<string, number> = {};
    const currents: Record<string, number> = {};
    for (const pin of pins) {
      volts[pin] = volt(netOf(pin)) - gnd;
      currents[pin] = 0;
    }
    let power = 0;
    branches(chip.model).forEach(([a, b], j) => {
      const r = result.parts[chip.resistors[j]];
      if (!r) return;
      currents[a] += r.pins.a ?? 0;
      currents[b] += r.pins.b ?? 0;
      power += r.power;
    });
    volts.vcc = volt(netOf('vcc')) - gnd;
    if (chip.model.kind === 'shift595') {
      const q = chip.model.q;
      SHIFT_OUTPUTS.forEach((_, i) => (volts[`logic.q${i}`] = q[i] === 'H' ? 1 : 0));
      volts['logic.z'] = q[0] === 'Z' ? 1 : 0;
    }
    for (const pin of pins) result.nets[`${chip.id}:${pin}`] = netOf(pin);
    const own: PartResult = { voltage: volts.vcc, current: currents.vcc, power, pins: currents, volts };
    for (let k = 0; k < pins.length; k++) {
      delete result.parts[chipHelperId(chip.id, k)];
      delete result.nets[`${chipHelperId(chip.id, k)}:n`];
    }
    chip.resistors.forEach((id) => {
      delete result.parts[id];
      delete result.nets[`${id}:a`];
      delete result.nets[`${id}:b`];
    });
    result.parts[chip.id] = own;
  }
}
