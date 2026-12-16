// Part inspector entries of the bus chips (models 'eeprom24' and 'shift595',
// busdevices.ts). Everything comes from the chip's PartResult: `volts` hold
// each pin against the chip's GND, the logic flags ('logic.*') and, for the
// EEPROM, the bridge's 'ee.*' values (busbridge.ts annotates the result).

import type { Quantity } from './inspect';
import { SHIFT_OUTPUTS } from './busdevices';
import type { PartResult } from './types';

const num = (id: string, label: string, kind: Quantity['kind'], unit: string, value: number): Quantity => ({ id, label, kind, unit, value });
const text = (id: string, label: string, value: string): Quantity => ({ id, label, kind: 'text', unit: '', value: NaN, text: value });
const hex = (n: number, digits = 2): string => n.toString(16).toUpperCase().padStart(digits, '0');

/** The outputs QA..QH as "10110000" (QA first), or "off" when they are high impedance. */
export function shiftPattern(r: PartResult): string {
  const v = r.volts ?? {};
  if ((v['logic.z'] ?? 0) >= 0.5) return 'off (high impedance)';
  return SHIFT_OUTPUTS.slice(0, 8).map((_, i) => ((v[`logic.q${i}`] ?? 0) >= 0.5 ? '1' : '0')).join('');
}

export function shiftQuantities(r: PartResult): Quantity[] {
  const v = r.volts ?? {};
  return [
    text('q', 'QA..QH', shiftPattern(r)),
    text('qhs', "QH'", (v['logic.q8'] ?? 0) >= 0.5 ? 'high' : 'low'),
    num('vcc', 'VCC', 'voltage', 'V', v.vcc ?? r.voltage),
    num('icc', 'I VCC (in)', 'current', 'A', r.pins.vcc ?? 0),
    num('p', 'P', 'power', 'W', r.power),
  ];
}

export function eepromQuantities(r: PartResult): Quantity[] {
  const v = r.volts ?? {};
  const out: Quantity[] = [
    text('state', 'State', (v['ee.powered'] ?? 0) < 0.5 ? 'no supply' : (v['ee.busy'] ?? 0) >= 0.5 ? 'writing (not answering)' : (v['ee.attached'] ?? 0) >= 0.5 ? 'on the bus' : 'not on a board bus'),
    text('address', 'I2C address', `0x${hex(v['ee.addr'] ?? 0x50)}`),
    num('size', 'Size', 'ratio', 'B', v['ee.bytes'] ?? 0),
    text('pointer', 'Address pointer', `0x${hex(v['ee.pointer'] ?? 0, 4)}`),
    num('writes', 'Bytes written', 'ratio', '', v['ee.writes'] ?? 0),
    num('reads', 'Bytes read', 'ratio', '', v['ee.reads'] ?? 0),
    text('wp', 'WP', (v['ee.wp'] ?? 0) >= 0.5 ? 'high (writes blocked)' : 'low'),
    num('vcc', 'VCC', 'voltage', 'V', v.vcc ?? r.voltage),
    num('icc', 'I VCC (in)', 'current', 'A', r.pins.vcc ?? 0),
  ];
  const row = (v['ee.row'] ?? 0) as number;
  const bytes = Array.from({ length: 8 }, (_, i) => hex(v[`ee.b${i}`] ?? 0)).join(' ');
  out.push(text('row', `Bytes at 0x${hex(row, 4)}`, bytes));
  if ((v['ee.stuck'] ?? 0) >= 0.5) out.push(text('bus', 'Bus', 'stuck: SDA or SCL stays low (pull-ups missing)'));
  return out;
}
