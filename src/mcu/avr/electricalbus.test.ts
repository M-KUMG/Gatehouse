// The I2C and SPI pins as electrical lines (uno.ts): open-drain SDA / SCL, the SPI master's pins, and a bus that
// only works with pull-ups. The TWI and SPI are driven through their registers (no toolchain needed) and the
// circuit is solved by the real mixed-signal bridge, so the levels the chip reads back come from the solver.
import { describe, expect, it } from 'vitest';
import type { SimInput } from '../../sim';
import { MixedSignal, SLICE_SECONDS, type BoardSlot, type SliceObserver } from '../mixedsignal';
import type { I2cDevice } from './i2c';
import { UNO_ELECTRICAL, UNO_IO, UnoEmulator } from './uno';

const BOARD = 1;
const idx = (id: string): number => UNO_IO.findIndex((p) => p.id === id);
const TWBR = 0xb8;
const TWSR = 0xb9;
const TWDR = 0xbb;
const TWCR = 0xbc;
const TWINT = 0x80;
const TWSTA = 0x20;
const TWSTO = 0x10;
const TWEN = 0x04;
const PORTC = 0x28;
const SPCR = 0x4c;
const SPDR = 0x4e;
const SPSR = 0x4d;

type Cpu = { data: Uint8Array; writeData(addr: number, value: number): void };
const cpuOf = (uno: UnoEmulator): Cpu => (uno as unknown as { chip: { cpu: Cpu } }).chip.cpu;

class Eeprom implements I2cDevice {
  readonly mem = new Uint8Array(256);
  private pointer = 0;
  private first = false;
  constructor(readonly address = 0x50) {}
  start(read: boolean): void {
    this.first = !read;
  }
  write(byte: number): boolean {
    if (this.first) this.pointer = byte;
    else this.mem[this.pointer++ & 0xff] = byte;
    this.first = false;
    return true;
  }
  read(): number {
    return this.mem[this.pointer++ & 0xff];
  }
}

/** A circuit of the board plus resistors: `rs[id] = ohms`, links as 'part.pin' pairs. */
function circuit(rs: Record<number, number>, links: [string, string][]): SimInput {
  const pin = (s: string) => ({ part: Number(s.split('.')[0]), pin: s.split('.')[1] });
  return {
    components: [
      { id: BOARD, model: { kind: 'board', rails: { ...UNO_ELECTRICAL.rails }, io: {} } },
      ...Object.entries(rs).map(([id, ohms]) => ({ id: Number(id), model: { kind: 'resistor' as const, ohms } })),
    ],
    links: [...links.map(([a, b]) => [pin(a), pin(b)] as [ReturnType<typeof pin>, ReturnType<typeof pin>]), [pin('1.gnd'), pin('1.gnd2')]],
  };
}

const PULL_UPS = circuit({ 2: 4700, 3: 4700 }, [['2.a', '1.5v'], ['2.b', '1.a4'], ['3.a', '1.5v'], ['3.b', '1.a5']]);
/** Wired to something, but nothing pulls the lines up. */
const NO_PULL_UPS = circuit({ 2: 1e6 }, [['2.a', '1.a4'], ['2.b', '1.a5']]);
/** Only SCL has a pull-up. */
const SCL_ONLY = circuit({ 3: 4700 }, [['3.a', '1.5v'], ['3.b', '1.a5']]);

class Rig {
  readonly uno = new UnoEmulator(new Uint8Array(32 * 1024));
  readonly mixed = new MixedSignal();
  /** Every drive code seen on each pin, from the pin events of every slice. */
  readonly seen = new Map<string, Set<string>>();
  constructor(input: SimInput) {
    const slot: BoardSlot = { partId: BOARD, io: UNO_IO, electrical: UNO_ELECTRICAL, emulator: this.uno, running: true };
    const observer: SliceObserver = {
      boards: () => {},
      slice: (_s, run) => {
        for (const d of [run.drives, ...run.events.map((e) => e.drives)]) {
          UNO_IO.forEach((p, j) => {
            const set = this.seen.get(p.id) ?? new Set<string>();
            set.add(d[j]);
            this.seen.set(p.id, set);
          });
        }
      },
    };
    this.mixed.observer = observer;
    this.mixed.setCircuit(input, [slot]);
  }
  setCircuit(input: SimInput): void {
    const slot: BoardSlot = { partId: BOARD, io: UNO_IO, electrical: UNO_ELECTRICAL, emulator: this.uno, running: true };
    this.mixed.setCircuit(input, [slot]);
  }
  get cpu(): Cpu {
    return cpuOf(this.uno);
  }
  ms(n: number): void {
    for (let i = 0; i < n; i++) this.mixed.advance(SLICE_SECONDS);
  }
  codes(pin: string): string {
    return [...(this.seen.get(pin) ?? [])].sort().join('');
  }
  /** One TWI step: write TWCR and wait up to `ms` for TWINT; returns the status (TWSR) or null if TWINT never came. */
  twi(control: number, ms = 3): number | null {
    this.cpu.writeData(TWCR, TWINT | TWEN | control);
    for (let i = 0; i < ms; i++) {
      this.ms(1);
      if (this.cpu.data[TWCR] & TWINT) return this.cpu.data[TWSR] & 0xf8;
    }
    return null;
  }
  /** START, SLA+W, one data byte, STOP. Returns the statuses (null: the step never completed). */
  transaction(address: number, data: number): (number | null)[] {
    const out: (number | null)[] = [this.twi(TWSTA)];
    this.cpu.writeData(TWDR, address << 1);
    out.push(this.twi(0));
    this.cpu.writeData(TWDR, data);
    out.push(this.twi(0));
    this.cpu.writeData(TWCR, TWINT | TWEN | TWSTO);
    this.ms(1);
    return out;
  }
}

describe('electrical I2C pins', () => {
  it('with pull-ups a write works and SDA / SCL are only ever pulled low or released, never driven high', () => {
    const rig = new Rig(PULL_UPS);
    const eeprom = new Eeprom();
    rig.uno.i2c.attach(eeprom);
    rig.cpu.writeData(TWBR, 72); // 100 kHz
    rig.ms(1);
    expect(rig.transaction(0x50, 0x42)).toEqual([0x08, 0x18, 0x28]); // START, SLA+W ACK, data ACK
    expect(rig.uno.i2cStuck).toBe(false);
    expect(rig.codes('a4')).toBe('LZ');
    expect(rig.codes('a5')).toBe('LZ');
    // The circuit agrees: released lines are pulled up to 5 V.
    expect(rig.mixed.pinVolts(BOARD, 'a4')).toBeGreaterThan(4.9);
    expect(rig.mixed.pinVolts(BOARD, 'a5')).toBeGreaterThan(4.9);
  });

  it('the first START right after the TWI is enabled does not wait for the end of the 1 ms slice', () => {
    const rig = new Rig(PULL_UPS);
    rig.uno.i2c.attach(new Eeprom());
    rig.uno.run(5600); // the sketch's start-up, then Wire.begin() and a first transfer
    rig.cpu.writeData(TWBR, 72);
    rig.cpu.writeData(PORTC, 0x30);
    rig.cpu.writeData(TWCR, TWEN);
    rig.cpu.writeData(TWCR, TWINT | TWEN | TWSTA);
    const events: { cycle: number; sda: string }[] = [];
    rig.mixed.observer = { boards: () => {}, slice: (_s, r) => events.push(...r.events.map((e) => ({ cycle: e.cycle, sda: e.drives[idx('a4')] }))) };
    rig.ms(1);
    const start = events.find((e) => e.sda === 'L');
    expect(start).toBeDefined();
    expect(start!.cycle - 5600).toBeLessThan(200);
  });

  it('INPUT_PULLUP on an unwired pin reads high at once, not after the next slice', () => {
    const rig = new Rig(circuit({}, []));
    rig.ms(1);
    rig.uno.run(5000);
    rig.cpu.writeData(0x2a, 0); // DDRD: input
    rig.cpu.writeData(0x2b, 0x04); // PORTD: pull-up on d2
    rig.uno.run(50);
    expect((rig.cpu.data[0x29] >> 2) & 1).toBe(1); // PIND
  });

  it('a pin that goes from output low to INPUT_PULLUP inside a slice reads high at once', () => {
    const rig = new Rig(circuit({}, []));
    rig.cpu.writeData(0x2a, 0x04); // DDRD: d2 output
    rig.cpu.writeData(0x2b, 0); // low
    rig.ms(2); // the bridge has seen d2 as an output
    expect(rig.uno.drives()[idx('d2')]).toBe('L');
    rig.cpu.writeData(0x2a, 0);
    rig.cpu.writeData(0x2b, 0x04); // pinMode(2, INPUT_PULLUP), no slice end in between
    expect((rig.cpu.data[0x29] >> 2) & 1).toBe(1);
  });

  it('an address with no device is NACKed on a working bus', () => {
    const rig = new Rig(PULL_UPS);
    rig.ms(1);
    expect(rig.transaction(0x51, 1)).toEqual([0x08, 0x20, null]);
  });

  it('without pull-ups the bus is stuck: the START never completes, even with the port pull-ups on', () => {
    const rig = new Rig(NO_PULL_UPS);
    rig.uno.i2c.attach(new Eeprom());
    rig.cpu.writeData(PORTC, 0x30); // what Wire.begin() does to SDA / SCL
    rig.ms(1);
    expect(rig.twi(TWSTA, 20)).toBeNull();
    expect(rig.uno.i2cStuck).toBe(true);
    expect(rig.codes('a4')).not.toContain('H');
    expect(rig.uno.drives()[idx('a4')]).toBe('Z'); // the internal pull-up (PORTC) is not applied while the TWI owns the pin
    expect(rig.mixed.pinVolts(BOARD, 'a5')).toBeLessThan(1);
  });

  it('a pull-up on SCL alone is not enough, and adding the missing pull-up lets the waiting START go on', () => {
    const rig = new Rig(SCL_ONLY);
    rig.uno.i2c.attach(new Eeprom());
    rig.ms(1);
    expect(rig.twi(TWSTA, 10)).toBeNull();
    expect(rig.uno.i2cStuck).toBe(true);
    rig.setCircuit(PULL_UPS);
    rig.ms(3);
    expect(rig.uno.i2cStuck).toBe(false);
    expect(rig.cpu.data[TWCR] & TWINT).toBeTruthy();
    expect(rig.cpu.data[TWSR] & 0xf8).toBe(0x08);
  });

  it('nothing wired to a4 / a5: the bus is ideal and works as before', () => {
    const rig = new Rig(circuit({}, []));
    const eeprom = new Eeprom();
    rig.uno.i2c.attach(eeprom);
    rig.ms(1);
    expect(rig.transaction(0x50, 0x42)).toEqual([0x08, 0x18, 0x28]);
    expect(rig.uno.i2cStuck).toBe(false);
    expect(rig.codes('a4')).toBe('LZ'); // still open-drain
  });

  it('is deterministic: the same circuit and steps give the same cycle-exact pin events', () => {
    const run = (): string => {
      const rig = new Rig(PULL_UPS);
      rig.uno.i2c.attach(new Eeprom());
      rig.ms(1);
      const events: string[] = [];
      rig.mixed.observer = { boards: () => {}, slice: (_s, r) => events.push(...r.events.map((e) => `${e.cycle}:${e.drives}`)) };
      rig.transaction(0x50, 0x42);
      return events.join(',');
    };
    expect(run()).toBe(run());
    expect(run().length).toBeGreaterThan(0);
  });
});

describe('electrical SPI pins', () => {
  const SPI_WIRED = circuit({ 2: 1000, 3: 1000 }, [['2.a', '1.d11'], ['2.b', '1.gnd'], ['3.a', '1.d12'], ['3.b', '1.gnd']]);
  const enable = (rig: Rig, mode: number): void => rig.cpu.writeData(SPCR, 0x50 | mode); // SPE | MSTR

  it('master mode: d13 (SCK) and d11 (MOSI) are driven, d12 (MISO) stays an input, d10 (SS) follows the port', () => {
    const rig = new Rig(SPI_WIRED);
    const seen: number[] = [];
    rig.uno.spi.setHandler((tx) => (seen.push(tx), 0x3c));
    rig.ms(1);
    expect(rig.uno.drives()[idx('d13')]).toBe('Z');
    enable(rig, 0x08); // CPOL = 1: SCK idles high
    expect(rig.uno.drives()[idx('d13')]).toBe('H');
    expect(rig.uno.drives()[idx('d11')]).toBe('L');
    expect(rig.uno.drives()[idx('d12')]).toBe('Z');
    rig.cpu.writeData(SPDR, 0xa5);
    rig.ms(1);
    expect(seen).toEqual([0xa5]);
    expect(rig.cpu.data[SPDR]).toBe(0x3c);
    expect(rig.cpu.data[SPSR] & 0x80).toBeTruthy();
    expect(rig.codes('d13')).toBe('HLZ');
    expect(rig.codes('d11')).toBe('HLZ');
    expect(rig.codes('d12')).toBe('Z'); // MISO is never driven by the chip
    expect(rig.codes('d10')).toBe('Z');
    // The circuit sees MOSI: 1 kohm to ground is a load on a pin the chip drives.
    expect(rig.mixed.pinVolts(BOARD, 'd11')).toBeDefined();
  });

  it('back to the port when SPI is switched off', () => {
    const rig = new Rig(SPI_WIRED);
    rig.ms(1);
    enable(rig, 0);
    expect(rig.uno.drives()[idx('d13')]).toBe('L');
    rig.cpu.writeData(SPCR, 0);
    expect(rig.uno.drives()[idx('d13')]).toBe('Z');
  });

  it('an unwired SPI keeps the synthetic MISO trace for the analyzer', () => {
    const rig = new Rig(circuit({}, []));
    rig.uno.spi.setHandler(() => 0xff);
    rig.ms(1);
    enable(rig, 0);
    rig.cpu.writeData(SPDR, 0x01);
    rig.ms(1);
    expect(rig.codes('d12')).toContain('H');
  });
});
