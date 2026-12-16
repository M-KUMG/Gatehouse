// Glue between the bus chips (busdevices.ts) and the mixed-signal bridge
// (src/mcu/mixedsignal.ts), which owns one BusDevices.
//
// Linking by nets: a chip pin is "on" a board pin when both are on the same
// net of the circuit (a wire, a junction, touching pins). That is how the
// bridge finds out, at every setCircuit,
//   - which board's I2C bus an EEPROM sits on (its SDA and SCL share nets with
//     the board's SDA / SCL pins, a4 / a5 on the Uno and Nano), and
//   - which board pin drives each input of a 74HC595 (or which other
//     74HC595's output, e.g. QH' to SER of the next one).
//
// EEPROM: the chip is attached to the board's I2cBus by 7-bit address while it
// is powered (VCC - GND at least 1.8 V), on a board, and not in its write
// cycle; the address comes from the A2..A0 pin levels. The bus operations are
// the emulated chip's own, so the timing is in CPU cycles. Whether the bus
// works at all (pull-ups) is the board's electrical bus (uno.ts, i2c.ts).
// The write cycle (5 ms) is counted in the bridge's simulated time, so it is
// known to within one 1 ms slice.
//
// 74HC595: the bridge gives every board pin change at its exact moment (the
// pin events of the slice, in cycle order, see `edge`), so SRCLK and RCLK
// edges are ordered like the CPU produced them even when several happen in
// one 1 ms slice. All chips see the levels from just before an event, so a
// chain (QH' to SER of the next chip) shifts like real flip-flops would. Pins
// that no board pin drives (OE, SRCLR tied to GND or VCC, a clock from a
// generator) are read from the circuit once per slice (`sense`), which is also
// how the supply is checked. The chip's output state is one drive string per
// chip ('H', 'L', 'Z' for QA..QH, QH'), appended to the boards' drive strings
// by the bridge, so the solver sees the outputs change at the same moment.

import type { BoardSlot } from '../mcu/mixedsignal';
import type { I2cBus, I2cDevice } from '../mcu/avr/i2c';
import {
  BUS_HIGH_FRACTION, BUS_LOW_FRACTION, BUS_MIN_VCC, SHIFT_INPUTS, SHIFT_OFF, SHIFT_OUTPUTS, Eeprom24, Shift595, eepromImage,
  type EepromModel, type ShiftInput, type ShiftLevels, type ShiftModel,
} from './busdevices';
import { buildNets } from './nets';
import type { ComponentModel, SimInput, SimResult } from './types';

/** What a board offers to I2C devices: the bus to attach to, the pin ids of its SDA and SCL, and whether it is stuck waiting for pull-ups. */
export interface I2cMaster {
  bus: I2cBus;
  sda: string;
  scl: string;
  stuck(): boolean;
}

/** The I2C master of a board's emulator (the Uno and Nano: a4 / a5), or null. */
export function i2cMasterOf(slot: BoardSlot): I2cMaster | null {
  const e = slot.emulator as unknown as { i2c?: I2cBus; i2cStuck?: boolean } | null;
  if (!e || !e.i2c || typeof e.i2c.attach !== 'function') return null;
  return { bus: e.i2c, sda: 'a4', scl: 'a5', stuck: () => e.i2cStuck === true };
}

type Source = { kind: 'board'; slot: number; pin: number } | { kind: 'chip'; chip: number; out: number } | null;

interface ShiftEntry {
  id: number;
  chip: Shift595;
  source: Record<ShiftInput, Source>;
  /** Levels read from the circuit (pins no board pin or chip output drives). */
  sensed: ShiftLevels;
  primed: boolean;
  out: string;
}

interface EepromEntry {
  id: number;
  signature: string;
  chip: Eeprom24;
  master: I2cMaster | null;
  powered: boolean;
  abits: number;
  /** What is attached to `master.bus` right now. */
  attached: I2cDevice[];
  vcc: number;
  sensed: boolean;
}

const DEFAULT_LEVELS: ShiftLevels = { ser: false, srclk: false, rclk: false, oe: true, srclr: true };

export class BusDevices {
  private shifts: ShiftEntry[] = [];
  private eeproms: EepromEntry[] = [];
  /** The last drive codes of each board, updated by `edge` while a slice is walked. */
  private codes: string[] = [];
  private slotsOf = new Map<number, number[]>();
  private time: () => number = () => 0;
  /** Chips are kept across setCircuit (same part id, same settings) so what a program wrote stays. */
  private readonly kept = new Map<number, Eeprom24>();
  private readonly keptShift = new Map<number, Shift595>();

  /** Any chip or I2C master to look after. */
  get active(): boolean {
    return this.shifts.length > 0 || this.eeproms.length > 0 || this.masterStates.length > 0;
  }

  /** Number of drive strings (one per 74HC595), appended after the boards'. */
  get count(): number {
    return this.shifts.length;
  }

  /** Link the chips of `circuit` to the boards and the I2C buses (every setCircuit). `time`: simulated seconds. */
  bind(circuit: SimInput, slots: readonly BoardSlot[], time: () => number): void {
    this.unbind();
    this.time = time;
    this.setMasters(slots);
    const chips = circuit.components.filter((c) => c.model.kind === 'eeprom24' || c.model.kind === 'shift595');
    this.codes = slots.map((s) => s.emulator?.drives() ?? 'Z'.repeat(s.io.length));
    if (chips.length === 0) {
      this.shifts = [];
      this.eeproms = [];
      this.slotsOf = new Map();
      this.kept.clear();
      this.keptShift.clear();
      return;
    }
    const nets = buildNets(circuit).index;
    const netOf = (part: number, pin: string): number | undefined => nets.get(`${part}:${pin}`);
    const boardNets = new Map<number, Source>();
    slots.forEach((s, i) => {
      s.io.forEach((p, j) => {
        const n = netOf(s.partId, p.id);
        if (n !== undefined && !boardNets.has(n)) boardNets.set(n, { kind: 'board', slot: i, pin: j });
      });
    });

    const shiftComps = chips.filter((c) => c.model.kind === 'shift595');
    const chipNets = new Map<number, Source>();
    shiftComps.forEach((c, k) => {
      SHIFT_OUTPUTS.forEach((pin, out) => {
        const n = netOf(c.id, pin);
        if (n !== undefined && !chipNets.has(n)) chipNets.set(n, { kind: 'chip', chip: k, out });
      });
    });
    const old = new Map(this.keptShift);
    this.keptShift.clear();
    this.shifts = shiftComps.map((c) => {
      const chip = old.get(c.id) ?? new Shift595();
      this.keptShift.set(c.id, chip);
      const source = {} as Record<ShiftInput, Source>;
      for (const pin of SHIFT_INPUTS) {
        const n = netOf(c.id, pin);
        source[pin] = n === undefined ? null : (boardNets.get(n) ?? chipNets.get(n) ?? null);
      }
      return { id: c.id, chip, source, sensed: { ...DEFAULT_LEVELS }, primed: false, out: chip.outputs() };
    });
    this.slotsOf = new Map();
    this.shifts.forEach((s, k) => {
      for (const src of Object.values(s.source)) {
        if (src?.kind !== 'board') continue;
        const list = this.slotsOf.get(src.slot) ?? [];
        if (!list.includes(k)) list.push(k);
        this.slotsOf.set(src.slot, list);
      }
    });

    const masters = slots.map((s) => i2cMasterOf(s));
    const previous = new Map(this.kept);
    this.kept.clear();
    this.eeproms = chips.filter((c) => c.model.kind === 'eeprom24').map((c) => {
      const model = c.model as EepromModel;
      const signature = JSON.stringify(model);
      const before = previous.get(c.id);
      const chip = before && this.signatureOf(before) === signature ? before : this.newEeprom(model);
      this.kept.set(c.id, chip);
      this.signatures.set(chip, signature);
      let master: I2cMaster | null = null;
      const sda = netOf(c.id, 'sda');
      const scl = netOf(c.id, 'scl');
      if (sda !== undefined && scl !== undefined) {
        slots.forEach((s, i) => {
          const m = masters[i];
          if (master || !m) return;
          if (netOf(s.partId, m.sda) === sda && netOf(s.partId, m.scl) === scl) master = m;
        });
      }
      const entry: EepromEntry = { id: c.id, signature, chip, master, powered: false, abits: 0, attached: [], vcc: 0, sensed: false };
      chip.onBusy = () => this.sync(entry);
      return entry;
    });
  }

  private readonly signatures = new WeakMap<Eeprom24, string>();
  private signatureOf(chip: Eeprom24): string | undefined {
    return this.signatures.get(chip);
  }

  private newEeprom(model: EepromModel): Eeprom24 {
    return new Eeprom24(model.kbit, eepromImage(model), () => this.time());
  }

  /** Take the chips off the buses they were on. */
  private unbind(): void {
    for (const e of this.eeproms) {
      this.detach(e);
      e.chip.onBusy = null;
    }
  }

  private detach(e: EepromEntry): void {
    if (e.master) for (const d of e.attached) e.master.bus.detach(d);
    e.attached = [];
  }

  /** Put the chip on, or take it off, its board's bus as its supply, address and write cycle say. */
  private sync(e: EepromEntry): void {
    const want = e.master && e.sensed && e.powered && !e.chip.busy() ? e.chip.ports(e.abits) : [];
    const same = want.length === e.attached.length && want.every((d, i) => d.address === e.attached[i].address);
    if (same) return;
    this.detach(e);
    if (!e.master) return;
    for (const d of want) e.master.bus.attach(d);
    e.attached = want;
  }

  /** The drive strings of the 74HC595 chips (QA..QH, QH'). */
  drives(): string[] {
    return this.shifts.map((s) => s.out);
  }

  /** Start of a slice's walk: every board's drive codes at the start of the slice. */
  begin(codes: readonly string[]): void {
    this.codes = [...codes];
    for (const e of this.eeproms) this.sync(e); // a write cycle may have ended
  }

  private levelOf(src: Source, fallback: boolean): boolean {
    if (src?.kind === 'board') {
      const c = this.codes[src.slot]?.[src.pin];
      return c === 'H' || c === 'P' ? true : c === 'L' ? false : fallback;
    }
    if (src?.kind === 'chip') {
      const c = this.shifts[src.chip]?.out[src.out];
      return c === 'H' ? true : c === 'L' ? false : fallback;
    }
    return fallback;
  }

  private levelsOf(s: ShiftEntry): ShiftLevels {
    const l = { ...DEFAULT_LEVELS };
    for (const pin of SHIFT_INPUTS) l[pin] = this.levelOf(s.source[pin], s.sensed[pin]);
    return l;
  }

  /**
   * A board's pins changed to `drives` (one pin event, in cycle order). Returns the chips whose outputs changed
   * (index = position among the 74HC595 chips). All chips read their inputs before any of them changes.
   */
  edge(slot: number, drives: string): { chip: number; drives: string }[] {
    this.codes[slot] = drives;
    const hit = this.slotsOf.get(slot);
    if (!hit) return [];
    const levels = hit.map((k) => this.levelsOf(this.shifts[k]));
    const changes: { chip: number; drives: string }[] = [];
    hit.forEach((k, n) => {
      const s = this.shifts[k];
      if (s.primed) s.chip.set(levels[n]);
      const out = s.chip.outputs();
      if (out !== s.out) changes.push({ chip: k, drives: out });
    });
    for (const c of changes) this.shifts[c.chip].out = c.drives;
    return changes;
  }

  /**
   * Read the circuit once per slice (the solved instant): supplies, address pins, WP, and the shift register inputs
   * no board pin drives. Returns true when a chip's outputs changed (the bridge solves again).
   */
  sense(r: SimResult): boolean {
    if (!r.converged) return false;
    let changed = false;
    const high = (v: number, vcc: number, was: boolean): boolean => (was ? v > BUS_LOW_FRACTION * vcc : v > BUS_HIGH_FRACTION * vcc);
    for (const s of this.shifts) {
      const v = r.parts[s.id]?.volts;
      if (!v) continue;
      const vcc = v.vcc ?? 0;
      const powered = vcc >= BUS_MIN_VCC;
      for (const pin of SHIFT_INPUTS) s.sensed[pin] = powered ? high(v[pin] ?? 0, vcc, s.sensed[pin]) : false;
      s.chip.setPowered(powered);
      const levels = this.levelsOf(s);
      if (s.primed) s.chip.set(levels);
      else {
        s.chip.init(levels);
        s.primed = true;
      }
      const out = s.chip.outputs();
      if (out !== s.out) {
        s.out = out;
        changed = true;
      }
    }
    for (const e of this.eeproms) {
      const v = r.parts[e.id]?.volts;
      if (!v) continue;
      const vcc = v.vcc ?? 0;
      const powered = vcc >= BUS_MIN_VCC;
      if (e.powered && !powered) e.chip.powerCycle();
      e.powered = powered;
      e.vcc = vcc;
      e.sensed = true;
      const level = (pin: string): boolean => powered && (v[pin] ?? 0) > 0.5 * vcc;
      e.abits = (level('a2') ? 4 : 0) | (level('a1') ? 2 : 0) | (level('a0') ? 1 : 0);
      e.chip.writeProtect = level('wp');
      this.sync(e);
    }
    return changed;
  }

  /** The model of a 74HC595 for the drive strings of a solve (`offset`: where the chips start in `drives`). */
  modelFn(drives: readonly string[], offset: number): ((partId: number) => ComponentModel | undefined) | undefined {
    if (this.shifts.length === 0) return undefined;
    return (partId) => {
      const k = this.shifts.findIndex((s) => s.id === partId);
      return k < 0 ? undefined : ({ kind: 'shift595', q: drives[offset + k] ?? SHIFT_OFF } satisfies ShiftModel);
    };
  }

  /** The bridge went back to time 0: registers cleared, write cycles over, EEPROM contents kept. */
  reset(): void {
    for (const s of this.shifts) {
      s.chip.shift = 0;
      s.chip.store = 0;
      s.primed = false;
      s.out = s.chip.outputs();
    }
    for (const e of this.eeproms) e.chip.powerCycle();
  }

  /**
   * The result with the bus chips' extra values: 'i2c.stuck' on each board with an I2C master, and 'ee.*' on each
   * EEPROM (address, size, pointer, counters, write cycle, the 8 bytes around the pointer). Returns a new result;
   * the one it was given (possibly cached) is not touched.
   */
  annotate(r: SimResult): SimResult {
    if (!this.active) return r;
    const parts = { ...r.parts };
    const add = (id: number, extra: Record<string, number>): void => {
      const p = parts[id];
      if (p) parts[id] = { ...p, volts: { ...p.volts, ...extra } };
    };
    for (const [id, stuck] of this.masterStates) add(id, { 'i2c.stuck': stuck() ? 1 : 0 });
    for (const e of this.eeproms) {
      const c = e.chip;
      const row = c.pointer - (c.pointer % 8);
      const extra: Record<string, number> = {
        'ee.master': e.master ? 1 : 0, 'ee.attached': e.attached.length > 0 ? 1 : 0, 'ee.powered': e.powered ? 1 : 0,
        'ee.busy': c.busy() ? 1 : 0, 'ee.addr': e.attached[0]?.address ?? (0x50 | e.abits), 'ee.bytes': c.geometry.bytes,
        'ee.pointer': c.pointer, 'ee.writes': c.writes, 'ee.reads': c.reads, 'ee.wp': c.writeProtect ? 1 : 0, 'ee.row': row,
        'ee.stuck': e.master?.stuck() ? 1 : 0,
      };
      for (let i = 0; i < 8; i++) extra[`ee.b${i}`] = c.mem[row + i] ?? 0;
      add(e.id, extra);
    }
    return { ...r, parts };
  }

  private masterStates: [number, () => boolean][] = [];

  /** Board part ids with an I2C master (for 'i2c.stuck'); set by `bind`. */
  private setMasters(slots: readonly BoardSlot[]): void {
    this.masterStates = [];
    for (const s of slots) {
      const m = i2cMasterOf(s);
      if (m) this.masterStates.push([s.partId, () => m.stuck()]);
    }
  }
}
