// Tool-backed tests of the bus chips: real sketches compiled with the wasm tools run on our Uno emulator inside the
// mixed-signal bridge, with a 24C02 EEPROM on a4 / a5 (Wire) or a 74HC595 on d2 / d3 / d4 (shiftOut). Skipped (with the
// reason in the suite name) when no toolchain is found, like electricalbus.tools.test.ts.
import { describe, expect, it } from 'vitest';
import { compileSketch } from '../build/wasm/pipeline';
import { BOARD_PROFILES } from '../build/wasm/profiles';
import { findToolchain, sharedNodeRunner } from '../build/wasm/node/toolchain';
import { parseIntelHex } from '../mcu/hex';
import { MixedSignal, SLICE_SECONDS } from '../mcu/mixedsignal';
import { UNO_ELECTRICAL, UNO_IO, UnoEmulator } from '../mcu/avr/uno';
import type { SimInput } from './index';

const toolchain = findToolchain();
const T = 120_000;
const pin = (s: string) => ({ part: Number(s.split('.')[0]), pin: s.split('.')[1] });

async function compile(sketch: string): Promise<Uint8Array> {
  const r = await compileSketch({ files: { 'main.ino': sketch }, profileId: 'uno' }, BOARD_PROFILES.uno, sharedNodeRunner(toolchain.dir!));
  if (!r.ok) throw new Error(`build failed:\n${r.errors.join('\n')}`);
  return parseIntelHex(r.hex, 32 * 1024).bytes;
}

const board = { id: 1, model: { kind: 'board' as const, rails: { ...UNO_ELECTRICAL.rails }, io: {} } };

/** Uno, a 24C02 (id 5) on a4 / a5, A0-A2 and WP to ground, optionally with 4.7 kohm pull-ups. */
function eepromCircuit(pullUps: boolean): SimInput {
  const components: SimInput['components'] = [board, { id: 5, model: { kind: 'eeprom24', kbit: 2 } }];
  const links: SimInput['links'] = [
    [pin('1.gnd'), pin('1.gnd2')], [pin('5.vcc'), pin('1.5v')], [pin('5.gnd'), pin('1.gnd')],
    [pin('5.sda'), pin('1.a4')], [pin('5.scl'), pin('1.a5')],
    [pin('5.a0'), pin('1.gnd')], [pin('5.a1'), pin('1.gnd')], [pin('5.a2'), pin('1.gnd')], [pin('5.wp'), pin('1.gnd')],
  ];
  if (pullUps) {
    components.push({ id: 6, model: { kind: 'resistor', ohms: 4700 } }, { id: 7, model: { kind: 'resistor', ohms: 4700 } });
    links.push([pin('6.a'), pin('1.5v')], [pin('6.b'), pin('1.a4')], [pin('7.a'), pin('1.5v')], [pin('7.b'), pin('1.a5')]);
  }
  return { components, links };
}

/** Uno, a 74HC595 (id 5): SER d2, SRCLK d3, RCLK d4, OE and SRCLR tied. */
const SHIFT_CIRCUIT: SimInput = {
  components: [board, { id: 5, model: { kind: 'shift595', q: 'ZZZZZZZZZ' } }],
  links: [
    [pin('1.gnd'), pin('1.gnd2')], [pin('5.vcc'), pin('1.5v')], [pin('5.gnd'), pin('1.gnd')],
    [pin('5.ser'), pin('1.d2')], [pin('5.srclk'), pin('1.d3')], [pin('5.rclk'), pin('1.d4')],
    [pin('5.oe'), pin('1.gnd')], [pin('5.srclr'), pin('1.5v')],
  ],
};

function run(bytes: Uint8Array, circuit: SimInput, ms: number): { serial: string; mixed: MixedSignal; uno: UnoEmulator } {
  const uno = new UnoEmulator(bytes);
  const mixed = new MixedSignal();
  mixed.setCircuit(circuit, [{ partId: 1, io: UNO_IO, electrical: UNO_ELECTRICAL, emulator: uno, running: true }]);
  let serial = '';
  for (let i = 0; i < ms; i++) serial += String.fromCharCode(...(mixed.advance(SLICE_SECONDS).get(1)?.usart0 ?? []));
  return { serial, mixed, uno };
}

const QS = ['qa', 'qb', 'qc', 'qd', 'qe', 'qf', 'qg', 'qh'];
const byteOnQ = (m: MixedSignal): number => QS.reduce((n, p, i) => n | (m.instant!.parts[5].volts![p] > 2.5 ? 1 << i : 0), 0);

const EEPROM_SKETCH = `#include <Wire.h>
void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.beginTransmission(0x50); Wire.write(0x10); Wire.write(0x42);
  Serial.print("w="); Serial.println(Wire.endTransmission());
  delay(10);
  Wire.beginTransmission(0x50); Wire.write(0x10);
  Wire.endTransmission(false);
  Wire.requestFrom(0x50, 1);
  Serial.print("r="); Serial.println(Wire.read(), HEX);
  Wire.beginTransmission(0x50); Wire.write(0x20); Wire.write(0x77);
  Wire.endTransmission();
  Wire.beginTransmission(0x50);
  Serial.print("busy="); Serial.println(Wire.endTransmission());
  delay(10);
  Wire.beginTransmission(0x50);
  Serial.print("ready="); Serial.println(Wire.endTransmission());
  Wire.beginTransmission(0x50); Wire.write(0x08);
  for (int i = 0; i < 4; i++) Wire.write(0xA0 + i);
  Wire.endTransmission();
  delay(10);
  Wire.beginTransmission(0x50); Wire.write(0x08); Wire.endTransmission(false);
  Wire.requestFrom(0x50, 4);
  Serial.print("page=");
  while (Wire.available()) { Serial.print(Wire.read(), HEX); Serial.print(' '); }
  Serial.println();
}
void loop() {}
`;

describe.skipIf(!toolchain.dir)(`24C02 EEPROM with a compiled Wire sketch (${toolchain.reason})`, () => {
  it('writes a byte, reads it back, answers nothing during the write cycle (ACK polling), and takes a page write', async () => {
    const r = run(await compile(EEPROM_SKETCH), eepromCircuit(true), 150);
    expect(r.serial).toBe('w=0\r\nr=42\r\nbusy=2\r\nready=0\r\npage=A0 A1 A2 A3 \r\n');
    const v = r.mixed.instant!.parts[5].volts!;
    expect(v['ee.writes']).toBe(1 + 1 + 4);
    expect(r.uno.i2cStuck).toBe(false);
  }, T);

  it('without pull-ups the sketch hangs in its first Wire call and the part reports the stuck bus', async () => {
    const r = run(await compile(EEPROM_SKETCH), eepromCircuit(false), 100);
    expect(r.serial).toBe('w='); // printed before endTransmission(), which never returns
    expect(r.uno.i2cStuck).toBe(true);
    expect(r.mixed.instant!.parts[1].volts!['i2c.stuck']).toBe(1);
    expect(r.mixed.instant!.parts[5].volts!['ee.stuck']).toBe(1);
  }, T);
});

describe.skipIf(!toolchain.dir)(`74HC595 with a compiled shiftOut sketch (${toolchain.reason})`, () => {
  it('shiftOut(MSBFIRST, 0xA5) and a latch pulse show the byte on QA..QH', async () => {
    const sketch = `void setup() {
  pinMode(2, OUTPUT); pinMode(3, OUTPUT); pinMode(4, OUTPUT);
  digitalWrite(4, LOW);
  shiftOut(2, 3, MSBFIRST, 0xA5);
  digitalWrite(4, HIGH);
}
void loop() {}
`;
    const r = run(await compile(sketch), SHIFT_CIRCUIT, 5);
    expect(byteOnQ(r.mixed)).toBe(0xa5);
    expect(r.mixed.instant!.parts[5].volts!.qa).toBeGreaterThan(4.9); // bit 0 of 0xA5 is 1: QA is a driven high
    expect(r.mixed.instant!.parts[5].volts!.qb).toBeLessThan(0.1);
  }, T);

  it('a counter written in a loop: each latched value shows on the outputs, and the outputs hold until the next latch', async () => {
    const sketch = `void setup() { pinMode(2, OUTPUT); pinMode(3, OUTPUT); pinMode(4, OUTPUT); Serial.begin(115200); }
void loop() {
  static byte n = 0;
  digitalWrite(4, LOW);
  shiftOut(2, 3, MSBFIRST, n);
  digitalWrite(4, HIGH);
  n += 0x11;
  delay(2);
}
`;
    const bytes = await compile(sketch);
    const uno = new UnoEmulator(bytes);
    const mixed = new MixedSignal();
    mixed.setCircuit(SHIFT_CIRCUIT, [{ partId: 1, io: UNO_IO, electrical: UNO_ELECTRICAL, emulator: uno, running: true }]);
    const seen: number[] = [];
    for (let i = 0; i < 12; i++) {
      mixed.advance(SLICE_SECONDS);
      seen.push(byteOnQ(mixed));
    }
    // Every shown value is one of the latched values 0x00, 0x11, 0x22 ... (the byte sent in the previous pass), never a half-shifted one.
    for (const v of seen) expect(v % 0x11, `0x${v.toString(16)}`).toBe(0);
    expect(new Set(seen).size).toBeGreaterThan(2);
  }, T);
});
