// Bus chips as parts: the I2C EEPROM (24C02 ... 24LC256, model 'eeprom24') and
// the 74HC595 shift register (model 'shift595'), see sim/busdevices.ts for the
// models and sim/busbridge.ts for how they meet the boards.
//
// Both are DIP chips drawn and numbered like the real packages (art/dip8.ts,
// art/dip16.ts) and not mirrorable (a mirrored DIP is the chip upside down).
//
// EEPROM state: `value` the size in kbit (the part number follows: 2 = 24C02
// ... 256 = 24LC256), `pattern` the power-on contents, `data` an optional hex
// text over it from address 0 (saved with the project; no editor yet, it is
// set by editing the project file). What a program writes at run time stays
// in the running simulation only (it is not saved back).

import { dip16Art, dip16Pins } from './art/dip16';
import { dip8Art, dip8Pins } from './art/dip8';
import { formatSI } from './format';
import { t } from './i18n';
import type { PartState, PartType } from './parts';
import {
  EEPROM_DEFAULT_KBIT, EEPROM_KBIT_CHOICES, EEPROM_PATTERNS, SHIFT_OUTPUTS, eepromGeometry, isHexData,
} from './sim/busdevices';
import type { PartResult } from './sim';

/** Printed type name of an EEPROM of this size. */
export function eepromTitle(kbit: number): string {
  return kbit >= 256 ? '24LC256' : `24C${String(kbit).padStart(2, '0')}`;
}

const eepromArt = (kbit: number) => dip8Art({
  title: eepromTitle(kbit),
  subtitle: 'I2C EEPROM',
  bottom: ['A0', 'A1', 'A2', 'GND'],
  top: ['VCC', 'WP', 'SCL', 'SDA'], // left to right: pins 8, 7, 6, 5
});

const SHIFT = dip16Art({
  title: '74HC595',
  subtitle: '8-BIT SHIFT REGISTER',
  bottom: ['QB', 'QC', 'QD', 'QE', 'QF', 'QG', 'QH', 'GND'],
  top: ['VCC', 'QA', 'SER', 'OE', 'RCLK', 'SRCLK', 'SRCLR', "QH'"], // left to right: pins 16 ... 9
});

export const EEPROM_PIN_POINTS = dip8Pins([
  ['a0', 'A0 (1, address bit 0)'],
  ['a1', 'A1 (2, address bit 1)'],
  ['a2', 'A2 (3, address bit 2)'],
  ['gnd', 'GND (4, ground)'],
  ['sda', 'SDA (5, I2C data; needs a pull-up resistor)'],
  ['scl', 'SCL (6, I2C clock; needs a pull-up resistor)'],
  ['wp', 'WP (7, write protect: high blocks writes)'],
  ['vcc', 'VCC (8, supply)'],
]);

export const SHIFT_PIN_POINTS = dip16Pins([
  ['qb', 'QB (1, output B)'],
  ['qc', 'QC (2, output C)'],
  ['qd', 'QD (3, output D)'],
  ['qe', 'QE (4, output E)'],
  ['qf', 'QF (5, output F)'],
  ['qg', 'QG (6, output G)'],
  ['qh', 'QH (7, output H)'],
  ['gnd', 'GND (8, ground)'],
  ['qhs', "QH' (9, serial out: chain to the next SER)"],
  ['srclr', 'SRCLR (10, low clears the shift register)'],
  ['srclk', 'SRCLK (11, shift clock)'],
  ['rclk', 'RCLK (12, storage clock)'],
  ['oe', 'OE (13, output enable: low = outputs on)'],
  ['ser', 'SER (14, serial data in)'],
  ['qa', 'QA (15, output A)'],
  ['vcc', 'VCC (16, supply)'],
]);

const eepromKbit = (s: PartState): number => (s.value !== undefined && EEPROM_KBIT_CHOICES.includes(s.value) ? s.value : EEPROM_DEFAULT_KBIT);

/** The hex of a saved image must fit the part (and be hex). */
function validateEeprom(s: PartState): string | null {
  if (s.value !== undefined && !EEPROM_KBIT_CHOICES.includes(s.value)) return 'Choose one of the listed sizes.';
  if (s.data !== undefined) {
    if (!isHexData(s.data)) return 'Contents must be hex digits, two per byte.';
    if (s.data.length / 2 > eepromGeometry(eepromKbit(s)).bytes) return 'Contents are larger than the chip.';
  }
  return null;
}

const hex = (n: number, digits: number): string => n.toString(16).toUpperCase().padStart(digits, '0');

/** Hover text of the EEPROM: where it sits, the state of the bus, the pointer and the traffic. */
export function eepromReadout(r: PartResult): string[] {
  const v = r.volts ?? {};
  const bytes = v['ee.bytes'] ?? 0;
  const state = (v['ee.powered'] ?? 0) < 0.5
    ? t('no supply')
    : (v['ee.busy'] ?? 0) >= 0.5
      ? t('writing, not answering')
      : (v['ee.master'] ?? 0) < 0.5
        ? t('SDA and SCL are not on a board\'s I2C pins')
        : t('ready');
  const lines = [
    t('Address 0x{address} · {size} bytes · {state}', { address: hex(v['ee.addr'] ?? 0x50, 2), size: bytes, state }),
    t('Pointer 0x{pointer} · written {writes} · read {reads}', { pointer: hex(v['ee.pointer'] ?? 0, 4), writes: v['ee.writes'] ?? 0, reads: v['ee.reads'] ?? 0 }),
  ];
  if ((v['ee.stuck'] ?? 0) >= 0.5) lines.push(stuckBusText());
  return lines;
}

/** The warning shown (the readout, the red "!") when the board's I2C bus waits for a pull-up that is not there. */
export function stuckBusText(): string {
  return t('The I2C bus is stuck: SDA or SCL does not read high. Add pull-up resistors (about 4.7 kΩ) from both lines to the supply.');
}

/** Hover text of the shift register: the outputs and the supply. */
export function shiftReadout(r: PartResult): string[] {
  const v = r.volts ?? {};
  const off = (v['logic.z'] ?? 0) >= 0.5;
  const pattern = SHIFT_OUTPUTS.slice(0, 8).map((_, i) => ((v[`logic.q${i}`] ?? 0) >= 0.5 ? '1' : '0')).join('');
  return [
    off ? t('Outputs off (OE high or no supply)') : t('QA..QH {pattern}', { pattern }),
    t('VCC {volts} · {amps}', { volts: formatSI(v.vcc ?? r.voltage, 'V'), amps: formatSI(r.pins.vcc ?? 0, 'A') }),
  ];
}

const SHIFT_WARN_VOLTS = 6;
const SHIFT_BURN_VOLTS = 7;
const SHIFT_WARN_AMPS = 0.035;
const SHIFT_BURN_AMPS = 0.1;

function shiftWarn(r: PartResult): string | null {
  const vcc = r.volts?.vcc ?? r.voltage;
  if (vcc > SHIFT_WARN_VOLTS) return t('VCC at {volts}, the 74HC595 is rated for {max} V.', { volts: formatSI(vcc, 'V'), max: SHIFT_WARN_VOLTS });
  const out = Math.max(0, ...SHIFT_OUTPUTS.map((p) => Math.abs(r.pins[p] ?? 0)));
  return out > SHIFT_WARN_AMPS ? t('An output carries {amps}, rated {max}.', { amps: formatSI(out, 'A'), max: formatSI(SHIFT_WARN_AMPS, 'A') }) : null;
}

function shiftBurn(r: PartResult): string | null {
  const vcc = r.volts?.vcc ?? r.voltage;
  if (vcc > SHIFT_BURN_VOLTS) return `overvoltage (${vcc.toFixed(1)} V, rated ${SHIFT_WARN_VOLTS} V)`;
  const out = Math.max(0, ...SHIFT_OUTPUTS.map((p) => Math.abs(r.pins[p] ?? 0)));
  return out > SHIFT_BURN_AMPS ? `output current ${(out * 1000).toFixed(0)} mA (rated ${SHIFT_WARN_AMPS * 1000} mA)` : null;
}

export const BUS_CHIP_PARTS: readonly PartType[] = [
  {
    id: 'eeprom24', name: 'I2C EEPROM (24Cxx)', ...eepromArt(EEPROM_DEFAULT_KBIT).art,
    pins: EEPROM_PIN_POINTS,
    defaults: { value: EEPROM_DEFAULT_KBIT, pattern: EEPROM_PATTERNS[0] },
    value: { label: 'Size', unit: 'kbit', min: EEPROM_KBIT_CHOICES[0], max: EEPROM_KBIT_CHOICES[EEPROM_KBIT_CHOICES.length - 1], options: EEPROM_KBIT_CHOICES },
    fields: [{ key: 'pattern', label: 'Power-on contents', unit: '', min: 0, max: 0, choices: EEPROM_PATTERNS }],
    validateSettings: validateEeprom,
    readout: eepromReadout,
    warnWhen: (r) => ((r.volts?.['ee.stuck'] ?? 0) >= 0.5 ? stuckBusText() : null),
    variant: (s) => {
      const kbit = eepromKbit(s);
      return kbit === EEPROM_DEFAULT_KBIT ? null : { key: `eeprom-${kbit}`, svg: eepromArt(kbit).art.svg };
    },
    sim: (s) => ({
      kind: 'eeprom24', kbit: eepromKbit(s),
      ...(s.pattern !== undefined && s.pattern !== EEPROM_PATTERNS[0] ? { pattern: s.pattern } : {}),
      ...(s.data ? { data: s.data } : {}),
    }),
  },
  {
    id: 'shift595', name: 'Shift register (74HC595)', ...SHIFT.art,
    pins: SHIFT_PIN_POINTS,
    readout: shiftReadout,
    warnWhen: shiftWarn,
    burnWhen: shiftBurn,
    variant: (s) => (s.burned ? { key: 'burned', svg: SHIFT.burned } : null),
    sim: (s) => (s.burned ? { kind: 'open' } : { kind: 'shift595', q: 'ZZZZZZZZZ' }),
  },
];
