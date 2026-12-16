// Tool-backed test of the electrical I2C bus: a real Wire sketch compiled with the wasm tools runs in our Uno
// emulator inside the mixed-signal bridge, with and without pull-ups on a4 / a5. Skipped (with the reason in the
// suite name) when no toolchain is found, like peripherals.tools.test.ts.
import { describe, expect, it } from 'vitest';
import { compileSketch } from '../../build/wasm/pipeline';
import { BOARD_PROFILES } from '../../build/wasm/profiles';
import { findToolchain, sharedNodeRunner } from '../../build/wasm/node/toolchain';
import type { SimInput } from '../../sim';
import { parseIntelHex } from '../hex';
import { MixedSignal, SLICE_SECONDS, type SliceObserver } from '../mixedsignal';
import type { I2cDevice } from './i2c';
import { UNO_ELECTRICAL, UNO_IO, UnoEmulator } from './uno';

const toolchain = findToolchain();
const T = 120_000;
const pin = (s: string) => ({ part: Number(s.split('.')[0]), pin: s.split('.')[1] });

async function compile(sketch: string): Promise<Uint8Array> {
  const r = await compileSketch({ files: { 'main.ino': sketch }, profileId: 'uno' }, BOARD_PROFILES.uno, sharedNodeRunner(toolchain.dir!));
  if (!r.ok) throw new Error(`build failed:\n${r.errors.join('\n')}`);
  return parseIntelHex(r.hex, 32 * 1024).bytes;
}

const board = { id: 1, model: { kind: 'board' as const, rails: { ...UNO_ELECTRICAL.rails }, io: {} } };
const res = (id: number, ohms: number) => ({ id, model: { kind: 'resistor' as const, ohms } });
const WITH_PULL_UPS: SimInput = {
  components: [board, res(2, 4700), res(3, 4700)],
  links: [[pin('2.a'), pin('1.5v')], [pin('2.b'), pin('1.a4')], [pin('3.a'), pin('1.5v')], [pin('3.b'), pin('1.a5')]],
};
const WITHOUT_PULL_UPS: SimInput = {
  components: [board, res(2, 1e6)],
  links: [[pin('2.a'), pin('1.a4')], [pin('2.b'), pin('1.a5')]],
};
const NOTHING_WIRED: SimInput = { components: [board], links: [] };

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

const WIRE = `#include <Wire.h>
void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.beginTransmission(0x50); Wire.write(0x10); Wire.write(0x42);
  Serial.print("w="); Serial.println(Wire.endTransmission());
  Wire.beginTransmission(0x50); Wire.write(0x10);
  Wire.endTransmission(false);
  Wire.requestFrom(0x50, 1);
  Serial.print("r="); Serial.println(Wire.read(), HEX);
  Wire.beginTransmission(0x51);
  Serial.print("x="); Serial.println(Wire.endTransmission());
}
void loop() {}
`;

/** Run `ms` milliseconds of simulated time in the bridge; returns the serial text and every drive code seen on a4 / a5. */
function run(bytes: Uint8Array, circuit: SimInput, ms: number): { serial: string; a4: string; a5: string; uno: UnoEmulator } {
  const uno = new UnoEmulator(bytes);
  const eeprom = new Eeprom();
  eeprom.mem[0x10] = 0x00;
  uno.i2c.attach(eeprom);
  const mixed = new MixedSignal();
  const seen = { a4: new Set<string>(), a5: new Set<string>() };
  const a4 = UNO_IO.findIndex((p) => p.id === 'a4');
  const a5 = UNO_IO.findIndex((p) => p.id === 'a5');
  const observer: SliceObserver = {
    boards: () => {},
    slice: (_s, r) => {
      for (const d of [r.drives, ...r.events.map((e) => e.drives)]) {
        seen.a4.add(d[a4]);
        seen.a5.add(d[a5]);
      }
    },
  };
  mixed.observer = observer;
  mixed.setCircuit(circuit, [{ partId: 1, io: UNO_IO, electrical: UNO_ELECTRICAL, emulator: uno, running: true }]);
  let serial = '';
  for (let i = 0; i < ms; i++) {
    const bytesOut = mixed.advance(SLICE_SECONDS).get(1);
    serial += String.fromCharCode(...(bytesOut?.usart0 ?? []));
  }
  return { serial, a4: [...seen.a4].sort().join(''), a5: [...seen.a5].sort().join(''), uno };
}

describe.skipIf(!toolchain.dir)(`electrical I2C with a compiled Wire sketch (${toolchain.reason})`, () => {
  it('with 4.7 kohm pull-ups to 5 V the sketch works; SDA and SCL are never driven high', async () => {
    const r = run(await compile(WIRE), WITH_PULL_UPS, 100);
    expect(r.serial).toBe('w=0\r\nr=42\r\nx=2\r\n'); // write ACKed, the byte read back, an empty address NACKed
    expect(r.a4).not.toContain('H');
    expect(r.a5).not.toContain('H');
    expect(r.a4).toContain('L');
    expect(r.uno.i2cStuck).toBe(false);
  }, T);

  it('without pull-ups the sketch hangs in its first Wire call, as on real hardware', async () => {
    const r = run(await compile(WIRE), WITHOUT_PULL_UPS, 100);
    expect(r.serial).toBe('w='); // printed before endTransmission(), which never returns
    expect(r.uno.i2cStuck).toBe(true);
    expect(r.a4).not.toContain('H');
  }, T);

  it('with nothing wired to a4 / a5 the ideal bus keeps old projects working', async () => {
    const r = run(await compile(WIRE), NOTHING_WIRED, 100);
    expect(r.serial).toBe('w=0\r\nr=42\r\nx=2\r\n');
    expect(r.uno.i2cStuck).toBe(false);
  }, T);
});
