// The I2C EEPROM and the 74HC595: the chip logic alone, then inside the mixed-signal bridge (a scripted board
// whose pin changes carry CPU-cycle stamps, and a real Uno emulator's I2C bus), then as parts (registration,
// save / load, readouts).
import { describe, expect, it } from 'vitest';
import { UNO_ELECTRICAL, UNO_IO, UnoEmulator } from '../mcu/avr/uno';
import { I2cBus } from '../mcu/avr/i2c';
import type { BoardEmulator, BoardInputs, SliceResult } from '../mcu/board';
import { MixedSignal, SLICE_SECONDS, type BoardSlot } from '../mcu/mixedsignal';
import { Scene } from '../model';
import { getPart, PARTS } from '../parts';
import { readProject } from '../project/read';
import { stringifyProject } from '../project/format';
import { Project } from '../project/project';
import { groupParts } from '../partcategories';
import { eepromReadout, shiftReadout } from '../buschipparts';
import {
  EEPROM_PINS, SHIFT595_PINS, Eeprom24, Shift595, eepromGeometry, eepromImage, expandBusChips, type ShiftLevels,
} from './busdevices';
import { solveCircuit, type SimInput } from './index';
import { buildNetlist } from '../simulation';
import { eepromQuantities, shiftQuantities } from './businspect';

const pin = (s: string) => ({ part: Number(s.split('.')[0]), pin: s.split('.')[1] });

// ------------------------------------------------------------------ EEPROM logic

/** The master's side of a transfer on an I2cBus. */
class Master {
  /** `settle`: called after a transfer that ended with STOP (lets the write cycle pass). */
  constructor(readonly bus: I2cBus, readonly address = 0x50, private readonly settle: () => void = () => {}) {}
  write(bytes: number[], stop = true): boolean {
    this.bus.start();
    if (!this.bus.connect(this.address, false)) return false;
    let ok = true;
    for (const b of bytes) ok = this.bus.write(b) && ok;
    if (stop) {
      this.bus.stop();
      this.settle();
    }
    return ok;
  }
  read(n: number, stop = true): number[] {
    this.bus.start();
    expect(this.bus.connect(this.address, true)).toBe(true);
    const out = Array.from({ length: n }, () => this.bus.read());
    if (stop) this.bus.stop();
    return out;
  }
}

function rig(kbit = 2, abits = 0, time = { now: 0 }, wait = true): { chip: Eeprom24; bus: I2cBus; m: Master; time: { now: number } } {
  const chip = new Eeprom24(kbit, null, () => time.now);
  const bus = new I2cBus();
  const ports = chip.ports(abits);
  for (const p of ports) bus.attach(p);
  // As the bridge does: off the bus while the write cycle runs.
  chip.onBusy = () => {
    for (const p of ports) bus.detach(p);
  };
  const settle = wait ? () => {
    time.now += 0.006;
    for (const p of ports) bus.attach(p);
  } : undefined;
  return { chip, bus, m: new Master(bus, 0x50 | (abits & 7), settle), time };
}

describe('Eeprom24 (the chip logic)', () => {
  it('geometry follows the part numbers', () => {
    expect(eepromGeometry(2)).toEqual({ bytes: 256, addrBytes: 1, blockBits: 0, pageBytes: 8 });
    expect(eepromGeometry(16)).toEqual({ bytes: 2048, addrBytes: 1, blockBits: 3, pageBytes: 16 });
    expect(eepromGeometry(32)).toEqual({ bytes: 4096, addrBytes: 2, blockBits: 0, pageBytes: 32 });
    expect(eepromGeometry(256)).toEqual({ bytes: 32768, addrBytes: 2, blockBits: 0, pageBytes: 64 });
  });

  it('starts blank (FF) and the pattern / saved data set the power-on image', () => {
    expect(eepromImage({ kbit: 2 }).every((b) => b === 0xff)).toBe(true);
    expect(Array.from(eepromImage({ kbit: 2, pattern: 'Counting up' }).slice(0, 4))).toEqual([0, 1, 2, 3]);
    expect(Array.from(eepromImage({ kbit: 2, pattern: 'Zeros', data: '0aff' }).slice(0, 3))).toEqual([0x0a, 0xff, 0]);
  });

  it('a byte write is committed at STOP and read back (random read: address, repeated START, read)', () => {
    const { m, chip } = rig();
    expect(m.write([0x10, 0x42])).toBe(true);
    expect(chip.mem[0x10]).toBe(0x42);
    expect(chip.writes).toBe(1);
    m.write([0x10], false);
    expect(m.read(1)).toEqual([0x42]);
  });

  it('nothing is written before STOP', () => {
    const { m, chip } = rig();
    m.write([0x20, 0x11], false);
    expect(chip.mem[0x20]).toBe(0xff);
  });

  it('sequential read continues from the pointer and wraps at the end of the chip', () => {
    const { m, chip } = rig(2);
    chip.mem[0xfe] = 1;
    chip.mem[0xff] = 2;
    chip.mem[0] = 3;
    m.write([0xfe], false);
    expect(m.read(3)).toEqual([1, 2, 3]);
  });

  it('page write wraps inside the 8-byte page (24C02) and later bytes replace earlier ones', () => {
    const { m, chip } = rig(2);
    m.write([0x06, 0xa0, 0xa1, 0xa2, 0xa3]); // 0x06, 0x07, then back to 0x00, 0x01
    expect(Array.from(chip.mem.slice(0, 2))).toEqual([0xa2, 0xa3]);
    expect(chip.mem[6]).toBe(0xa0);
    expect(chip.mem[7]).toBe(0xa1);
    expect(chip.mem[8]).toBe(0xff);
  });

  it('a 24LC256 takes two address bytes (high first), and its page is 64 bytes', () => {
    const { m, chip } = rig(256);
    m.write([0x12, 0x34, 0x99]);
    expect(chip.mem[0x1234]).toBe(0x99);
    m.write([0x12, 0x34], false);
    expect(m.read(1)).toEqual([0x99]);
    m.write([0x00, 0x3f, 1, 2]); // 0x3F is the last byte of the first page: the second byte wraps to 0x00
    expect(chip.mem[0x3f]).toBe(1);
    expect(chip.mem[0x00]).toBe(2);
  });

  it('a 24C16 takes the high address bits from the control byte (eight addresses, one chip)', () => {
    const { chip, bus, time } = rig(16);
    expect(bus.addresses()).toEqual([0x50, 0x51, 0x52, 0x53, 0x54, 0x55, 0x56, 0x57]);
    const m = new Master(bus, 0x53, () => {
      time.now += 0.006;
      for (const p of chip.ports(0)) bus.attach(p);
    });
    m.write([0x10, 0x77]);
    expect(chip.mem[0x310]).toBe(0x77);
    m.write([0x10], false);
    expect(m.read(1)).toEqual([0x77]);
  });

  it('WP high: the address is ACKed, data bytes are NACKed and nothing changes', () => {
    const { m, chip } = rig();
    chip.writeProtect = true;
    expect(m.write([0x10, 0x42])).toBe(false);
    expect(chip.mem[0x10]).toBe(0xff);
    chip.writeProtect = false;
    expect(m.write([0x10, 0x42])).toBe(true);
  });

  it('after a write the chip does not answer for 5 ms of simulated time (ACK polling), then does', () => {
    const t = { now: 1 };
    const { m, bus, chip } = rig(2, 0, t, false);
    m.write([0x00, 0x01]);
    expect(bus.addresses()).toEqual([]);
    expect(chip.busy()).toBe(true);
    t.now = 1.004;
    expect(chip.busy()).toBe(true);
    t.now = 1.005;
    expect(chip.busy()).toBe(false);
  });

  it('a read-only transfer or an address-only write starts no write cycle', () => {
    const { m, chip } = rig();
    m.write([0x10]);
    m.read(2);
    expect(chip.busy()).toBe(false);
    expect(chip.writes).toBe(0);
  });
});

// ------------------------------------------------------------------ 74HC595 logic

const L = (o: Partial<ShiftLevels>): ShiftLevels => ({ ser: false, srclk: false, rclk: false, oe: false, srclr: true, ...o });

function clockIn(c: Shift595, bits: boolean[]): void {
  for (const b of bits) {
    c.set(L({ ser: b }));
    c.set(L({ ser: b, srclk: true }));
    c.set(L({ ser: b }));
  }
}
const bitsMsbFirst = (v: number): boolean[] => Array.from({ length: 8 }, (_, i) => ((v >> (7 - i)) & 1) === 1);
const q = (c: Shift595): number => [...c.outputs().slice(0, 8)].reduce((n, ch, i) => n | (ch === 'H' ? 1 << i : 0), 0);

describe('Shift595 (the chip logic)', () => {
  function on(): Shift595 {
    const c = new Shift595();
    c.init(L({}));
    c.setPowered(true);
    return c;
  }

  it('MSB-first data ends with bit 7 on QH after the latch, bit 0 on QA', () => {
    const c = on();
    clockIn(c, bitsMsbFirst(0b10110010));
    expect(q(c)).toBe(0); // not latched yet
    c.set(L({ rclk: true }));
    expect(q(c)).toBe(0b10110010);
    expect(c.outputs()[0]).toBe('L'); // QA = bit 0
    expect(c.outputs()[7]).toBe('H'); // QH = bit 7
  });

  it('QH\' is the serial out: the first bit in appears there after 8 clocks, before any latch', () => {
    const c = on();
    clockIn(c, bitsMsbFirst(0x80));
    expect(c.outputs()[8]).toBe('H');
    clockIn(c, [false]);
    expect(c.outputs()[8]).toBe('L');
  });

  it('OE high turns QA..QH off (high impedance) but not QH\'; no supply turns everything off', () => {
    const c = on();
    clockIn(c, bitsMsbFirst(0xff));
    c.set(L({ rclk: true }));
    c.set(L({ oe: true }));
    expect(c.outputs()).toBe('ZZZZZZZZH');
    c.setPowered(false);
    expect(c.outputs()).toBe('ZZZZZZZZZ');
  });

  it('SRCLR low clears the shift register (not the storage register) and blocks shifting', () => {
    const c = on();
    clockIn(c, bitsMsbFirst(0xff));
    c.set(L({ rclk: true }));
    c.set(L({ srclr: false }));
    expect(c.shift).toBe(0);
    expect(q(c)).toBe(0xff);
    c.set(L({ srclr: false, ser: true }));
    c.set(L({ srclr: false, ser: true, srclk: true }));
    expect(c.shift).toBe(0);
  });

  it('SRCLK and RCLK rising together: the storage register gets the value from just before that shift', () => {
    const c = on();
    clockIn(c, bitsMsbFirst(0x0f));
    c.set(L({ ser: true, srclk: true, rclk: true }));
    expect(q(c)).toBe(0x0f);
    expect(c.shift).toBe(0x1f);
  });

  it('only rising edges count', () => {
    const c = on();
    c.set(L({ ser: true, srclk: true }));
    expect(c.shift).toBe(1);
    c.set(L({ ser: true }));
    expect(c.shift).toBe(1);
  });
});

// ------------------------------------------------------------------ in the bridge

/** A board whose pins follow a script of (cycle -> drive codes), at 1 MHz so a 1 ms slice is 1000 cycles. */
class Scripted implements BoardEmulator {
  readonly clockHz = 1_000_000;
  readonly io = UNO_IO;
  readonly electrical = UNO_ELECTRICAL;
  cycles = 0;
  constructor(private readonly at: (cycle: number) => string) {}
  drives(): string {
    return this.at(this.cycles);
  }
  run(cycles: number): SliceResult {
    const start = this.cycles;
    const result: SliceResult = { start, end: start + cycles, drives: this.drives(), events: [], serial: {} };
    let last = result.drives;
    for (let c = start + 1; c <= start + cycles; c++) {
      this.cycles = c;
      const now = this.drives();
      if (now !== last) result.events.push({ cycle: c, drives: (last = now) });
    }
    return result;
  }
  setInputs(_: BoardInputs): void {}
  serialBaud(): number | null {
    return null;
  }
  sendSerial(): void {}
}

/** Drive codes with the given pins high. */
const codes = (high: string[]): string => UNO_IO.map((p) => (high.includes(p.id) ? 'H' : 'L')).join('');

/** shiftOut(ser, srclk, MSBFIRST, v) as pin edges 5 cycles apart from `start`, then a pulse on rclk. */
function shiftScript(values: number[], start = 100): (cycle: number) => string {
  const events: { cycle: number; high: string[] }[] = [];
  let ser = false;
  let clk = false;
  let rclk = false;
  const push = (cycle: number): void => {
    events.push({ cycle, high: [...(ser ? ['d2'] : []), ...(clk ? ['d3'] : []), ...(rclk ? ['d4'] : [])] });
  };
  let t = start;
  for (const v of values) {
    for (let i = 7; i >= 0; i--) {
      ser = ((v >> i) & 1) === 1;
      push(t);
      clk = true;
      push(t + 2);
      clk = false;
      push(t + 4);
      t += 6;
    }
  }
  rclk = true;
  push(t + 2);
  rclk = false;
  push(t + 4);
  return (cycle) => codes([...events].reverse().find((e) => e.cycle <= cycle)?.high ?? []);
}

const BOARD = 1;
const slotOf = (emulator: BoardEmulator): BoardSlot => ({ partId: BOARD, io: UNO_IO, electrical: UNO_ELECTRICAL, emulator, running: true });

/** A board, one or more 74HC595 (ids 2, 3, ...): SER d2, SRCLK d3, RCLK d4, OE and SRCLR as given; QH' of each chip to SER of the next. */
function chipCircuit(chips: number, opts: { oe?: 'gnd' | '5v'; vcc?: boolean } = {}): SimInput {
  const components: SimInput['components'] = [{ id: BOARD, model: { kind: 'board', rails: { ...UNO_ELECTRICAL.rails }, io: {} } }];
  const links: SimInput['links'] = [[pin('1.gnd'), pin('1.gnd2')]];
  for (let k = 0; k < chips; k++) {
    const id = 2 + k;
    components.push({ id, model: { kind: 'shift595', q: 'ZZZZZZZZZ' } });
    if (opts.vcc !== false) links.push([pin(`${id}.vcc`), pin('1.5v')]);
    links.push([pin(`${id}.gnd`), pin('1.gnd')], [pin(`${id}.srclk`), pin('1.d3')], [pin(`${id}.rclk`), pin('1.d4')]);
    links.push([pin(`${id}.oe`), pin(`1.${opts.oe ?? 'gnd'}`)], [pin(`${id}.srclr`), pin('1.5v')]);
    links.push(k === 0 ? [pin(`${id}.ser`), pin('1.d2')] : [pin(`${id}.ser`), pin(`${id - 1}.qhs`)]);
  }
  return { components, links };
}

// `instant` is the solution for the pins as they are right now (`result` is smoothed over 10 ms for display).
const outputsOf = (r: MixedSignal, id: number): number =>
  ['qa', 'qb', 'qc', 'qd', 'qe', 'qf', 'qg', 'qh'].reduce((n, p, i) => n | ((r.instant!.parts[id].volts![p] ?? 0) > 2.5 ? 1 << i : 0), 0);

describe('74HC595 in the bridge (cycle-ordered edges from one slice)', () => {
  it('a whole shiftOut and latch inside ONE 1 ms slice shows the byte on QA..QH as real driven pins', () => {
    const ms = new MixedSignal();
    ms.setCircuit(chipCircuit(1), [slotOf(new Scripted(shiftScript([0b10110010])))]);
    expect(ms.result!.parts[2].volts!.qa).toBeCloseTo(0, 1); // powered, OE low, zeros stored: driven low
    ms.advance(SLICE_SECONDS);
    expect(outputsOf(ms, 2)).toBe(0b10110010);
    const v = ms.instant!.parts[2].volts!;
    expect(v.qh).toBeGreaterThan(4.9); // QH high: close to the 5 V rail
    expect(v.qa).toBeLessThan(0.1);
    expect(v.vcc).toBeCloseTo(5, 3);
  });

  it('outputs source current into a load through 50 ohm (a pin driving a resistor to GND)', () => {
    const input = chipCircuit(1);
    input.components.push({ id: 9, model: { kind: 'resistor', ohms: 450 } });
    input.links.push([pin('2.qh'), pin('9.a')], [pin('9.b'), pin('1.gnd')]);
    const ms = new MixedSignal();
    ms.setCircuit(input, [slotOf(new Scripted(shiftScript([0x80])))]);
    ms.advance(SLICE_SECONDS);
    expect(ms.instant!.parts[9].current).toBeCloseTo(5 / 500, 4); // 10 mA
    expect(ms.instant!.parts[2].pins.qh).toBeCloseTo(-5 / 500, 4);
  });

  it('two chips in a chain (QH\' to SER): 16 bits leave the first byte in the second chip', () => {
    const ms = new MixedSignal();
    ms.setCircuit(chipCircuit(2), [slotOf(new Scripted(shiftScript([0xa5, 0x3c])))]);
    ms.advance(SLICE_SECONDS);
    expect(outputsOf(ms, 3)).toBe(0xa5);
    expect(outputsOf(ms, 2)).toBe(0x3c);
  });

  it('the same sequence gives the same outputs when run again (deterministic)', () => {
    const run = (): number => {
      const ms = new MixedSignal();
      ms.setCircuit(chipCircuit(1), [slotOf(new Scripted(shiftScript([0x5a])))]);
      ms.advance(SLICE_SECONDS);
      return outputsOf(ms, 2);
    };
    expect(run()).toBe(run());
    expect(run()).toBe(0x5a);
  });

  it('OE tied to 5 V: the outputs are high impedance; without a supply nothing is driven', () => {
    const off = new MixedSignal();
    off.setCircuit(chipCircuit(1, { oe: '5v' }), [slotOf(new Scripted(shiftScript([0xff])))]);
    off.advance(SLICE_SECONDS);
    expect(off.instant!.parts[2].volts!['logic.z']).toBe(1);
    expect(outputsOf(off, 2)).toBe(0);
    const dead = new MixedSignal();
    dead.setCircuit(chipCircuit(1, { vcc: false }), [slotOf(new Scripted(shiftScript([0xff])))]);
    dead.advance(SLICE_SECONDS);
    expect(dead.instant!.parts[2].volts!['logic.z']).toBe(1);
  });

  it('the registers clear when the bridge is reset', () => {
    const ms = new MixedSignal();
    ms.setCircuit(chipCircuit(1), [slotOf(new Scripted(shiftScript([0xff])))]);
    ms.advance(SLICE_SECONDS);
    expect(outputsOf(ms, 2)).toBe(0xff);
    ms.reset();
    expect(outputsOf(ms, 2)).toBe(0);
  });
});

// ------------------------------------------------------------------ EEPROM in the bridge

const eeprom = (extra: Record<string, unknown> = {}): SimInput['components'][number] => ({ id: 5, model: { kind: 'eeprom24', kbit: 2, ...extra } as never });

/** Uno + EEPROM (id 5); `pullUps`: 4.7 kohm from a4 and a5 to 5 V; `a0`: A0 wired to 5 V. */
function eepromCircuit(opts: { pullUps?: boolean; a0?: boolean; wp?: boolean; sda?: boolean } = {}): SimInput {
  const components: SimInput['components'] = [{ id: BOARD, model: { kind: 'board', rails: { ...UNO_ELECTRICAL.rails }, io: {} } }, eeprom()];
  const links: SimInput['links'] = [
    [pin('1.gnd'), pin('1.gnd2')], [pin('5.vcc'), pin('1.5v')], [pin('5.gnd'), pin('1.gnd')],
    [pin('5.scl'), pin('1.a5')], [pin('5.a1'), pin('1.gnd')], [pin('5.a2'), pin('1.gnd')],
    [pin('5.a0'), pin(opts.a0 ? '1.5v' : '1.gnd')], [pin('5.wp'), pin(opts.wp ? '1.5v' : '1.gnd')],
  ];
  if (opts.sda !== false) links.push([pin('5.sda'), pin('1.a4')]);
  if (opts.pullUps) {
    components.push({ id: 6, model: { kind: 'resistor', ohms: 4700 } }, { id: 7, model: { kind: 'resistor', ohms: 4700 } });
    links.push([pin('6.a'), pin('1.5v')], [pin('6.b'), pin('1.a4')], [pin('7.a'), pin('1.5v')], [pin('7.b'), pin('1.a5')]);
  }
  return { components, links };
}

describe('EEPROM in the bridge (attached to the board\'s I2C bus by the nets)', () => {
  const start = (input: SimInput): { ms: MixedSignal; uno: UnoEmulator } => {
    const uno = new UnoEmulator(new Uint8Array(32 * 1024));
    const ms = new MixedSignal();
    ms.setCircuit(input, [slotOf(uno)]);
    return { ms, uno };
  };

  it('SDA and SCL on a4 / a5 and a supply: the chip answers at 0x50, and the A pins choose the address', () => {
    expect(start(eepromCircuit({ pullUps: true })).uno.i2c.addresses()).toEqual([0x50]);
    expect(start(eepromCircuit({ pullUps: true, a0: true })).uno.i2c.addresses()).toEqual([0x51]);
  });

  it('without SDA on the board, or without a supply, nothing answers; the readout says why', () => {
    const noSda = start(eepromCircuit({ pullUps: true, sda: false }));
    expect(noSda.uno.i2c.addresses()).toEqual([]);
    expect(noSda.ms.result!.parts[5].volts!['ee.master']).toBe(0);
    const links = eepromCircuit({ pullUps: true }).links.filter(([a, b]) => !(a.part === 5 && a.pin === 'vcc') && !(b.part === 5 && b.pin === 'vcc'));
    const unpowered = start({ ...eepromCircuit({ pullUps: true }), links });
    expect(unpowered.uno.i2c.addresses()).toEqual([]);
    expect(unpowered.ms.result!.parts[5].volts!['ee.powered']).toBe(0);
  });

  it('bus operations reach the chip; WP high blocks the write; a write cycle takes it off the bus until 5 ms passed', () => {
    const { ms, uno } = start(eepromCircuit({ pullUps: true }));
    const m = new Master(uno.i2c);
    expect(m.write([0x10, 0x42])).toBe(true);
    expect(uno.i2c.addresses()).toEqual([]); // writing
    ms.advance(SLICE_SECONDS); // the bridge checks the clock at the start of each slice
    expect(uno.i2c.addresses()).toEqual([]);
    for (let i = 0; i < 6; i++) ms.advance(SLICE_SECONDS);
    expect(uno.i2c.addresses()).toEqual([0x50]);
    m.write([0x10], false);
    expect(m.read(1)).toEqual([0x42]);
    expect(ms.result!.parts[5].volts!['ee.writes']).toBe(1);
  });

  it('WP wired high: the data byte is NACKed', () => {
    const { uno } = start(eepromCircuit({ pullUps: true, wp: true }));
    expect(new Master(uno.i2c).write([0x10, 0x42])).toBe(false);
  });

  it('keeps what a program wrote across a circuit edit that does not change the chip', () => {
    const uno = new UnoEmulator(new Uint8Array(32 * 1024));
    const ms = new MixedSignal();
    const input = eepromCircuit({ pullUps: true });
    ms.setCircuit(input, [slotOf(uno)]);
    new Master(uno.i2c).write([0x20, 0x66]);
    for (let i = 0; i < 6; i++) ms.advance(SLICE_SECONDS);
    ms.setCircuit({ ...input, components: [...input.components, { id: 8, model: { kind: 'resistor', ohms: 1000 } }] }, [slotOf(uno)]);
    const m = new Master(uno.i2c);
    m.write([0x20], false);
    expect(m.read(1)).toEqual([0x66]);
  });

  it('a bus without pull-ups: the board reports it stuck (i2c.stuck) and the chip readout carries it', () => {
    const { ms, uno } = start(eepromCircuit());
    expect(ms.result!.parts[BOARD].volts!['i2c.stuck']).toBe(0);
    // The chip's TWI start waits when SDA / SCL do not read high: drive the TWI like the sketch would.
    const cpu = (uno as unknown as { chip: { cpu: { writeData(a: number, v: number): void } } }).chip.cpu;
    cpu.writeData(0xbc, 0x04 | 0x20 | 0x80); // TWEN, TWSTA, TWINT: START
    ms.advance(SLICE_SECONDS);
    expect(uno.i2cStuck).toBe(true);
    expect(ms.result!.parts[BOARD].volts!['i2c.stuck']).toBe(1);
    expect(ms.result!.parts[5].volts!['ee.stuck']).toBe(1);
    expect(getPart('eeprom24')!.warnWhen!(ms.result!.parts[5], {})).toMatch(/pull-up/);
  });

  it('with the EEPROM\'s own wires but no board: an ideal old project (nothing on a4 / a5) is untouched', () => {
    const uno = new UnoEmulator(new Uint8Array(32 * 1024));
    const ms = new MixedSignal();
    ms.setCircuit({ components: [{ id: BOARD, model: { kind: 'board', rails: { ...UNO_ELECTRICAL.rails }, io: {} } }], links: [] }, [slotOf(uno)]);
    expect(uno.i2c.addresses()).toEqual([]);
    expect(ms.result!.parts[BOARD].volts!['i2c.stuck']).toBe(0);
  });
});

// ------------------------------------------------------------------ the solver side and the parts

describe('bus chip models in the solver', () => {
  it('pins in the package order; an expanded chip leaves no helper parts in the result', () => {
    expect(EEPROM_PINS).toHaveLength(8);
    expect(SHIFT595_PINS).toHaveLength(16);
    const input: SimInput = {
      components: [
        { id: 1, model: { kind: 'battery', volts: 5, rInternal: 0.1 } },
        { id: 2, model: { kind: 'shift595', q: 'HLZZZZZZH' } },
        { id: 3, model: { kind: 'resistor', ohms: 1000 } },
      ],
      links: [[pin('1.pos'), pin('2.vcc')], [pin('1.neg'), pin('2.gnd')], [pin('2.qa'), pin('3.a')], [pin('3.b'), pin('1.neg')]],
    };
    expect(expandBusChips(input).chips).toHaveLength(1);
    const r = solveCircuit(input);
    expect(r.converged).toBe(true);
    expect(Object.keys(r.parts).map(Number).sort((a, b) => a - b)).toEqual([1, 2, 3]);
    expect(r.parts[3].current).toBeCloseTo(5 / 1050, 4);
    expect(r.parts[2].volts!['logic.q0']).toBe(1);
    expect(r.parts[2].volts!['logic.q1']).toBe(0);
  });
});

describe('bus chip parts', () => {
  it('are registered once, DIP packages in pin order, in a menu section of their own', () => {
    for (const id of ['eeprom24', 'shift595']) expect(PARTS.filter((p) => p.id === id)).toHaveLength(1);
    const e = getPart('eeprom24')!;
    const s = getPart('shift595')!;
    expect(e.pins.map((p) => p.id)).toEqual([...EEPROM_PINS]);
    expect(s.pins.map((p) => p.id)).toEqual([...SHIFT595_PINS]);
    expect([e.cols, e.rows, s.cols, s.rows]).toEqual([5, 4, 9, 4]);
    expect(s.pins.find((p) => p.id === 'qa')).toMatchObject({ x: 2, y: 0 });
    expect(s.pins.find((p) => p.id === 'vcc')).toMatchObject({ x: 1, y: 0 });
    expect(s.pins.find((p) => p.id === 'qb')).toMatchObject({ x: 1, y: 4 });
    expect(s.pins.find((p) => p.id === 'qhs')).toMatchObject({ x: 8, y: 0 });
    const bus = groupParts(PARTS).find((g) => g.id === 'bus');
    expect(bus?.name).toBe('Memory & bus chips');
    expect(bus?.parts.map((p) => p.id)).toEqual(['eeprom24', 'shift595']);
  });

  it('the EEPROM drawing carries the part number of its size', () => {
    const e = getPart('eeprom24')!;
    expect(e.svg).toContain('24C02');
    expect(e.variant!({ value: 256 })!.svg).toContain('24LC256');
    expect(e.variant!({ value: 16 })!.svg).toContain('24C16');
  });

  it('the models carry the settings; a burned shift register is open', () => {
    const e = getPart('eeprom24')!;
    expect(e.sim!({ value: 32, pattern: 'Zeros', data: 'ab' })).toEqual({ kind: 'eeprom24', kbit: 32, pattern: 'Zeros', data: 'ab' });
    expect(e.sim!({})).toEqual({ kind: 'eeprom24', kbit: 2 });
    expect(getPart('shift595')!.sim!({ burned: true })).toEqual({ kind: 'open' });
  });

  it('validate the saved contents', () => {
    const e = getPart('eeprom24')!;
    expect(e.validateSettings!({ value: 2, data: 'zz' })).toMatch(/hex/);
    expect(e.validateSettings!({ value: 2, data: '00'.repeat(257) })).toMatch(/larger/);
    expect(e.validateSettings!({ value: 3 })).toMatch(/listed sizes/);
    expect(e.validateSettings!({ value: 2, data: '00'.repeat(256) })).toBeNull();
  });

  it('save and load keep the size, the pattern and the contents; bad contents are refused', () => {
    const project = new Project();
    project.scene.add({ typeId: 'eeprom24', col: 0, row: 0, rotation: 0, state: { value: 32, pattern: 'Counting up', data: '0a0b' } });
    project.scene.add({ typeId: 'shift595', col: 0, row: 8, rotation: 0 });
    const text = stringifyProject(project.serialize());
    const again = readProject(text);
    const part = again.parts.find((p: { typeId: string }) => p.typeId === 'eeprom24')!;
    expect(part.state).toMatchObject({ value: 32, pattern: 'Counting up', data: '0a0b' });
    expect(again.parts.some((p: { typeId: string }) => p.typeId === 'shift595')).toBe(true);
    expect(() => readProject(text.replace('"0a0b"', '"0a0"'))).toThrow(/hex/);
    expect(() => readProject(text.replace('"Counting up"', '"Fancy"'))).toThrow(/pattern/);
  });

  it('a project that had no bus chips loads as before (Scene still works)', () => {
    const scene = new Scene();
    scene.add({ typeId: 'resistor', col: 0, row: 0, rotation: 0 });
    expect(scene.parts).toHaveLength(1);
  });

  it('readouts and inspector rows show the pattern, the pointer and a stuck bus', () => {
    const shift = shiftReadout({ voltage: 5, current: 0, power: 0, pins: {}, volts: { vcc: 5, 'logic.q0': 1, 'logic.q2': 1, 'logic.z': 0 } });
    expect(shift[0]).toContain('10100000');
    const off = shiftReadout({ voltage: 5, current: 0, power: 0, pins: {}, volts: { vcc: 5, 'logic.z': 1 } });
    expect(off[0]).toContain('off');
    const ee = eepromReadout({ voltage: 5, current: 0, power: 0, pins: {}, volts: { 'ee.powered': 1, 'ee.master': 1, 'ee.addr': 0x50, 'ee.bytes': 256, 'ee.pointer': 0x11, 'ee.writes': 3, 'ee.stuck': 1 } });
    expect(ee.join('\n')).toMatch(/0x50/);
    expect(ee.join('\n')).toMatch(/0011/);
    expect(ee.join('\n')).toMatch(/pull-up/);
    const rows = eepromQuantities({ voltage: 5, current: 0, power: 0, pins: {}, volts: { 'ee.powered': 1, 'ee.master': 1, 'ee.attached': 1, 'ee.b0': 0x42, 'ee.row': 0x10 } });
    expect(rows.find((x) => x.id === 'row')?.text).toMatch(/^42 /);
    expect(shiftQuantities({ voltage: 5, current: 0, power: 0, pins: {}, volts: { 'logic.q7': 1 } }).find((x) => x.id === 'q')?.text).toBe('00000001');
  });
});

describe('from the editor: wires on the grid reach the bridge', () => {
  it('an EEPROM wired to the Uno\'s a4 / a5 (with 4.7 kohm pull-ups) answers at 0x50; the same chip with its SDA unwired does not', () => {
    const build = (wireSda: boolean): { uno: UnoEmulator; ms: MixedSignal } => {
      const scene = new Scene();
      const uno = scene.add({ typeId: 'uno', col: 0, row: 0, rotation: 0 });
      const chip = scene.add({ typeId: 'eeprom24', col: 80, row: 0, rotation: 0 });
      const up1 = scene.add({ typeId: 'resistor', col: 80, row: 20, rotation: 0, state: { value: 4700 } });
      const up2 = scene.add({ typeId: 'resistor', col: 80, row: 30, rotation: 0, state: { value: 4700 } });
      const wire = (a: [number, string], b: [number, string]): void => {
        expect(scene.addWire({ partId: a[0], pinId: a[1] }, { partId: b[0], pinId: b[1] })).not.toBeNull();
      };
      if (wireSda) wire([uno.id, 'a4'], [chip.id, 'sda']);
      wire([uno.id, 'a5'], [chip.id, 'scl']);
      wire([uno.id, '5v'], [chip.id, 'vcc']);
      for (const p of ['gnd', 'a0', 'a1', 'a2', 'wp']) wire([uno.id, 'gnd'], [chip.id, p]);
      wire([uno.id, '5v'], [up1.id, 'a']);
      wire([up1.id, 'b'], [uno.id, 'a4']);
      wire([uno.id, '5v'], [up2.id, 'a']);
      wire([up2.id, 'b'], [uno.id, 'a5']);
      const emulator = new UnoEmulator(new Uint8Array(32 * 1024));
      const ms = new MixedSignal();
      ms.setCircuit(buildNetlist(scene).input, [{ partId: uno.id, io: UNO_IO, electrical: UNO_ELECTRICAL, emulator, running: true }]);
      return { uno: emulator, ms };
    };
    expect(build(true).uno.i2c.addresses()).toEqual([0x50]);
    expect(build(false).uno.i2c.addresses()).toEqual([]);
  });
});
