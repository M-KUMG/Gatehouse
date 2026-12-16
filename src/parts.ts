// Part type definitions: all data. Sizes are in grid cells; the artwork
// (SVG, see src/art) fills a (cols x rows) cell box and its leads end on
// grid points, which is where the pins are.
// To add a part: draw its art in src/art and add one entry below.

import { PSU_ART, drawPsuLamp, psuLabel, psuSvg } from './art/psu';
import { SIGGEN_ART, siggenSvg } from './art/siggen';
import { RELAY_ART, drawRelayContacts, relaySvg } from './art/relay';
import { MOTOR_PART } from './motorpart';
import { contactRatingField } from './switchrating';
import {
  RELAY_COIL_VOLTS, RELAY_CONTACT_BURN_AMPS, RELAY_CONTACT_WARN_AMPS, RELAY_DEFAULT_VOLTS,
  contactAmps, relayCoilSettings, relayModel, type RelayCoilSettings,
} from './sim/relay';
import { SIGNAL_MAX_HZ, SIGNAL_MIN_HZ, SIGNAL_OUT_OHMS, SIGNAL_WAVES, type SignalWave } from './sim/signal';
import { CAPACITOR_ART, capacitorArt } from './art/capacitor';
import { ECAP_ART, ecapArt } from './art/ecap';
import { INDUCTOR_ART } from './art/inductor';
import { BATTERY_ART } from './art/battery';
import { BATTERY_9V_ART } from './art/battery9v';
import { DIODE_ART } from './art/diode';
import { DIODE_CATALOGS, DIODE_FIELDS, diodeModel, type DiodeField, type DiodeSettings } from './diodepresets';
import { partPresetName, type PartCatalog } from './partpresets';
import { bjtEditor, igbtEditor, igbtRatings, mosfetEditor, REVERSED_BJT_PRESETS, type TransistorSettings } from './transistorpresets';
import { GROUND_ART } from './art/ground';
import { LED_ART, LED_BURNED_SVG, drawLedGlow, ledColorSvg } from './art/led';
import { AC_PARTS } from './acparts';
import { IC_PARTS } from './icparts';
import { BUS_CHIP_PARTS } from './buschipparts';
import { isLedColor, ledColorOf, ledModelOf } from './ledcolor';
import { POT_ART, POT_KNOB, drawPotPointer } from './art/pot';
import { PUSH_BUTTON_ART, PUSH_BUTTON_PRESSED_SVG } from './art/pushbutton';
import { RESISTOR_ART, resistorArt } from './art/resistor';
import { TOGGLE_ART, TOGGLE_ON_SVG } from './art/toggle';
import { NMOS_ART, PMOS_ART, mosfetArt } from './art/to220';
import { IGBT_ART, IGBT_BURNED_SVG, PIGBT_ART, PIGBT_BURNED_SVG, igbtArt } from './art/to247';
import { DRIVER_ART, DRIVER_BURNED_SVG, DRIVER_PIN_POINTS } from './art/driver';
import { driverReadout } from './devicereadouts';
import { driverStress } from './sim/driver';
import { GATE_PARTS } from './gateparts';
import { DIODE_FAMILY_PARTS, OUTPUT_SENSOR_PARTS } from './basicparts';
import { PNP_ART, TRANSISTOR_ART, transistorArt } from './art/transistor';
import { NANO_ART, NANO_LEFT, NANO_RESET, NANO_RIGHT, drawNanoLeds } from './art/nano';
import { PICO_ART, PICO_GROUNDS, PICO_LEFT, PICO_RIGHT, drawPicoLeds } from './art/pico';
import { UNO_ART, UNO_BOTTOM, UNO_RESET, UNO_TOP, drawUnoLeds, type HeaderPin } from './art/uno';
import { ART_CELL } from './art/common';
import { diodeReadout, ecapReadout, igbtReadout, mosfetReadout, pnpReadout, reactiveReadout } from './devicereadouts';
import type { BoardSpec } from './mcu/board';
import { NANO_SPEC, UNO_SPEC } from './mcu/avr/uno';
import { PICO_SPEC } from './mcu/rp2040/spec';
import { parseBoardId } from './project/boardidparse';
import { ledBrightness } from './sim/inspect';
import { dielectricVolts, igbtStress, plainCapStress, polarizedCapStress, type Stress } from './sim/ratings';
import { partSpec, specStress } from './sim/specs';
import {
  BC547, BC557, GENERIC_IGBT, GENERIC_PIGBT, LOGIC_NMOS, POWER_PMOS, type ComponentModel, type PartResult,
} from './sim';

/** What a placed part remembers besides its position. Plain serializable data. */
export interface PartState extends RelayCoilSettings, Partial<DiodeSettings>, TransistorSettings {
  /** The part number used to fill a diode's editable settings. */
  diodePreset?: string;
  /** The part number used to fill another component's editable settings. */
  partPreset?: string;
  /** Switches and buttons: contact closed. */
  closed?: boolean;
  /** Potentiometer wiper, 0..1. */
  position?: number;
  /** Editable main value (ohms for resistors and potentiometers, farads for capacitors, henries for inductors). */
  value?: number;
  /** Destroyed (too much current, or a rating rule: see PartType.burnWhen). */
  burned?: boolean;
  /** Why it burned ("too much current", "reverse voltage ..."), set together with `burned`. */
  burnedBy?: string;
  /** Boards only: the user's display name (see project/boardname.ts); without it the board shows its default label. */
  name?: string;
  /** Boards only: the emulated clock in hertz, one of CLOCK_CHOICES (see mcu/clock.ts); without it the board runs at 16 MHz. */
  clockHz?: number;
  /** I2C EEPROM only: the power-on contents, one of EEPROM_PATTERNS, and optional saved bytes as hex text over them (see buschipparts.ts). */
  pattern?: string;
  data?: string;
  /** Logic gates only: the supply (logic high) level in volts, one of GATE_VCC_CHOICES (see gateparts.ts). */
  vcc?: number;
  /** LDR only: the light falling on it in lux, LDR_MIN_LUX..LDR_MAX_LUX (see ldrOhms in basicparts.ts). */
  lux?: number;
  /** Normal LED only: its color as "#rrggbb" (see ledcolor.ts); without it the LED is red. */
  color?: string;
  /** NTC thermistor only: its temperature in degrees Celsius, NTC_MIN_C..NTC_MAX_C (see ntcOhms in basicparts.ts). */
  temp?: number;
  /** Function generator only: waveform, amplitude (peak, V), offset (V) and square duty (0..1); `value` is its frequency in Hz. */
  wave?: SignalWave;
  /** Power supply only: the current limit in amps (`value` is its voltage). */
  limit?: number;
  amp?: number;
  offset?: number;
  duty?: number;
  /** AC supply only: the frequency in Hz (`value` is its RMS voltage). */
  freq?: number;
  /** Bulbs: the rated voltage (RMS); transformer: the primary voltage (`value` is its secondary voltage). */
  volts?: number;
  ratedWatts?: number;
  dcr?: number;
  ldrOhmsAt10Lux?: number;
  ldrGamma?: number;
  thermistorOhms?: number;
  thermistorBeta?: number;
  transformerVa?: number;
  motorNoLoadRpm?: number;
  motorNoLoadAmps?: number;
  motorStallAmps?: number;
  buzzerMinVolts?: number;
  buzzerMaxVolts?: number;
  buzzerRatedAmps?: number;
  contactAmps?: number;
}

/** One more editable field in a part's popup beside its main `value` (a function generator's waveform, amplitude, ...). */
export interface ExtraField {
  key: 'wave' | 'amp' | 'offset' | 'duty' | 'limit' | 'freq' | 'volts' | keyof RelayCoilSettings | DiodeField
    | 'ratedWatts' | 'dcr' | 'ldrOhmsAt10Lux' | 'ldrGamma' | 'thermistorOhms' | 'thermistorBeta' | 'transformerVa'
    | 'motorNoLoadRpm' | 'motorNoLoadAmps' | 'motorStallAmps' | 'buzzerMinVolts' | 'buzzerMaxVolts' | 'buzzerRatedAmps' | 'contactAmps' | 'pattern'
    | keyof TransistorSettings;
  label: string;
  unit: string;
  min: number;
  max: number;
  /** Text choices instead of a number (the waveform name). */
  choices?: readonly string[];
  /** Preset-dependent default. Leaving the field blank restores this value. */
  defaultValue?(state: PartState): number;
}

export interface PinDef {
  id: string;
  name: string;
  /** Grid point inside the unrotated cell box: 0..cols, 0..rows. */
  x: number;
  y: number;
}

export interface PartType {
  id: string;
  name: string;
  cols: number;
  rows: number;
  /** Standalone SVG document, viewBox (cols * ART_CELL) x (rows * ART_CELL). */
  svg: string;
  pins: readonly PinDef[];
  /** Pairs of pins that are the same piece of metal inside the part. */
  links?: readonly (readonly [string, string])[];
  /** State of a newly placed part. */
  defaults?: PartState;
  /**
   * The editable `state.value` (or `state[key]`). With `options` only those
   * values are allowed (the popup offers a choice list).
   */
  value?: { label: string; unit: string; min: number; max: number; key?: 'value' | 'vcc' | 'lux' | 'temp'; options?: readonly number[] };
  /** The part's color can be chosen (a color wheel unfolds the bar instead of the value editor): state.color. */
  colorable?: boolean;
  /** More fields in the same popup (the popup then stays open after each change; see valueedit.ts). */
  fields?: readonly ExtraField[];
  /** Searchable manufacturer presets for this part's editable settings. */
  catalog?: PartCatalog;
  /** Validate relationships between settings after a single edit or loading a project. */
  validateSettings?(state: PartState): string | null;
  /** Mouse behavior: closed while held, flips on click, or has a knob to turn. */
  control?: 'momentary' | 'toggle' | 'knob';
  /** Knob circle in cells inside the unrotated cell box. */
  knob?: { x: number; y: number; r: number };
  /** Amps above which the part is warned about / destroyed. */
  warnAbove?: number;
  burnAbove?: number;
  /**
   * Rating rules beyond the current limits above (voltage, polarity, ...):
   * the warning text while the part is overstressed, or null. Shown in the
   * hover readout and as the red "!" (see partWarning).
   */
  warnWhen?(result: PartResult, state: PartState): string | null;
  /**
   * The reason the part is destroyed by this result, or null. A burned part
   * stays burned (state.burned, state.burnedBy) until it is clicked; its
   * `sim` and `variant` show it burned. See burnReason and Simulation.burnParts.
   */
  burnWhen?(result: PartResult, state: PartState): string | null;
  /** Different artwork for some states (key identifies the look), or null for `svg`. */
  variant?(state: PartState): { key: string; svg: string } | null;
  /** Live drawing on top of the artwork; the canvas is in art units, unrotated. */
  overlay?(ctx: CanvasRenderingContext2D, state: PartState, result: PartResult | undefined, partId?: number): void;
  /** Hover text lines for the simulated values (default: chosen from the pins, see src/readout.ts). */
  readout?(result: PartResult, state?: PartState): string[];
  /** Electrical model; its pin names are this part's pin ids. */
  sim?(state: PartState): ComponentModel;
  /**
   * True for parts whose mirror image is a different layout (see "Which parts
   * can be mirrored" above PARTS). Absent means false. See canMirror and
   * PlacedPart.mirrorX.
   */
  mirrorable?: boolean;
  /** A microcontroller board: runs programs (see src/mcu). */
  board?: BoardSpec;
  /**
   * Boards: the reset button drawn on the art, as a box in cells inside the
   * unrotated cell box. A click on it (not a drag) resets the board; it
   * rotates with the part (see src/boardcontrols.ts).
   */
  resetButton?: { x: number; y: number; w: number; h: number };
  /**
   * Boards: file extensions (lower case, no dot) of the source files that can
   * be imported into this board's folder. A board type without any accepts no
   * imports. A future Raspberry Pi Pico type lists 'py' and friends here; the
   * explorer needs no change.
   */
  sourceExtensions?: readonly string[];
}

const DEFAULT_OHMS = 220;
/** Programmable power supply: default and largest set voltage, output resistance. */
export const DEFAULT_PSU_VOLTS = 5;
export const PSU_MAX_VOLTS = 1000;
export const DEFAULT_PSU_LIMIT = 1;
export const PSU_MAX_AMPS = 20;
export const PSU_MIN_AMPS = 0.001;
const relayDefaults = (state: PartState): Required<RelayCoilSettings> => relayCoilSettings(state.value ?? RELAY_DEFAULT_VOLTS);

/**
 * The coil's voltage as the winding feels it: the current through it times its resistance. The terminal voltage is
 * not used for the ratings: when the switch feeding a coil opens, the coil's own inductive kick (L di/dt, thousands
 * of volts for a moment, a spark at a real switch) shows on it, and that does not damage a relay; only a lasting
 * overvoltage does, and that drives a proportionally larger current.
 */
function relayWarning(r: PartResult, s: PartState): string | null {
  const { coilVolts: nominal, coilOhms } = relayModel(s.value ?? RELAY_DEFAULT_VOLTS, s);
  const v = Math.abs(r.current) * coilOhms;
  if (v > 1.3 * nominal) return `Coil at ${v.toFixed(1)} V, rated ${nominal} V.`;
  const i = contactAmps(r);
  return i > RELAY_CONTACT_WARN_AMPS ? `Contacts carry ${i.toFixed(1)} A, rated ${RELAY_CONTACT_WARN_AMPS} A.` : null;
}

function relayBurn(r: PartResult, s: PartState): string | null {
  const { coilVolts: nominal, coilOhms } = relayModel(s.value ?? RELAY_DEFAULT_VOLTS, s);
  const v = Math.abs(r.current) * coilOhms;
  if (v > 2 * nominal) return `coil overvoltage (${v.toFixed(1)} V, rated ${nominal} V)`;
  const i = contactAmps(r);
  return i > RELAY_CONTACT_BURN_AMPS ? `contacts burned by ${i.toFixed(1)} A (rated ${RELAY_CONTACT_WARN_AMPS} A)` : null;
}

/** Function generator defaults: a 1 Hz square wave between 0 and 5 V. */
export const DEFAULT_SIGGEN = { freq: 1, wave: 'square' as SignalWave, amp: 2.5, offset: 2.5, duty: 0.5 };

/** A function generator's settings with defaults for anything missing or invalid. */
export function siggenSettings(s: PartState): { freq: number; wave: SignalWave; amp: number; offset: number; duty: number } {
  const wave = SIGNAL_WAVES.includes(s.wave as SignalWave) ? (s.wave as SignalWave) : DEFAULT_SIGGEN.wave;
  const ok = (v: number | undefined, d: number): number => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  return {
    freq: ok(s.value, DEFAULT_SIGGEN.freq), wave, amp: ok(s.amp, DEFAULT_SIGGEN.amp),
    offset: ok(s.offset, DEFAULT_SIGGEN.offset), duty: ok(s.duty, DEFAULT_SIGGEN.duty),
  };
}
const DEFAULT_POT_OHMS = 10_000;
const DEFAULT_FARADS = 100e-9;
const DEFAULT_HENRIES = 10e-3;
/** Series resistance that keeps an ideal reactive part from making a singular matrix. */
const REACTIVE_SERIES_OHMS = 0.01;
export const LED_WARN_AMPS = 0.03;
const DEFAULT_ECAP_FARADS = 100e-6;
/** Rated voltage of the electrolytic capacitor when none is set (settable per part: `volts`). */
export const ECAP_RATED_VOLTS = 16;
/** Rated voltage of the ordinary (ceramic) capacitor when none is set. */
export const CAP_RATED_VOLTS = 50;
export const CAP_MIN_RATED_VOLTS = 1;
export const CAP_MAX_RATED_VOLTS = 1000;
const ratedOf = (s: PartState, fallback: number): number => (typeof s.volts === 'number' && Number.isFinite(s.volts) ? s.volts : fallback);
const RATED_FIELD = { key: 'volts', label: 'Rated voltage', unit: 'V', min: CAP_MIN_RATED_VOLTS, max: CAP_MAX_RATED_VOLTS } as const;
const POWER_FIELD = { key: 'ratedWatts', label: 'Power rating', unit: 'W', min: 0.001, max: 100, defaultValue: () => 0.25 } as const;

/**
 * Typical ESR of a general-purpose aluminium electrolytic: 5 ohm / sqrt(C in
 * uF), i.e. 0.5 ohm at 100 uF, 5 ohm at 1 uF, 0.16 ohm at 1000 uF, kept
 * within 0.01..20 ohm at the ends of the value range.
 */
export function ecapEsr(farads: number): number {
  return Math.min(20, Math.max(0.01, 5 / Math.sqrt(farads / 1e-6)));
}

/** The electrolytic capacitor against its ratings (polarity and rated voltage, see sim/ratings.ts). */
function ecapStress(r: PartResult, s: PartState): Stress {
  const esr = ecapEsr(s.value ?? DEFAULT_ECAP_FARADS);
  return polarizedCapStress(dielectricVolts(r.voltage, r.current, esr), ratedOf(s, ECAP_RATED_VOLTS));
}

/** The ordinary capacitor against its rated voltage (either polarity). */
function capStress(r: PartResult, s: PartState): Stress {
  return plainCapStress(dielectricVolts(r.voltage, r.current, REACTIVE_SERIES_OHMS), ratedOf(s, CAP_RATED_VOLTS));
}

/** An IGBT against its ratings, in its own frame (a P-IGBT's values with the signs turned round). */
function igbtPartStress(r: PartResult, polarity: 1 | -1, s: PartState): Stress {
  return igbtStress(polarity * (r.volts?.c ?? r.voltage), polarity * r.current, polarity * (r.volts?.g ?? 0), igbtRatings(s));
}

const warnText = (st: Stress): string | null => (st.level === 'ok' ? null : st.reason);
const burnText = (st: Stress): string | null => (st.level === 'burn' ? st.reason : null);

/** Why a part is overstressed now (the readout's warning and the red "!"), or null; never for a burned part. */
export function partWarning(type: PartType, r: PartResult, state: PartState): string | null {
  if (state.burned) return null;
  if (type.warnAbove !== undefined && Math.abs(r.current) > type.warnAbove) return 'Too much current: add a series resistor.';
  return type.warnWhen?.(r, state) ?? null;
}

/** Why a part is destroyed by this result (burnAbove first, then burnWhen), or null; never for a part already burned. */
export function burnReason(type: PartType, r: PartResult, state: PartState): string | null {
  if (state.burned) return null;
  if (type.burnAbove !== undefined && Math.abs(r.current) > type.burnAbove) return 'too much current';
  return type.burnWhen?.(r, state) ?? null;
}

/** 0..1 for an LED current (defined with the part inspector's values, src/sim/inspect.ts). */
export { ledBrightness };

/** Readout name of an Uno header pin, e.g. "D13 (LED L)", "D9 (PWM)". */
function unoPinName(p: HeaderPin): string {
  if (p.id.startsWith('d')) {
    const n = Number(p.id.slice(1));
    const extra = n === 13 ? ' (LED L)' : n === 0 ? ' (RX)' : n === 1 ? ' (TX)' : p.label.startsWith('~') ? ' (PWM)' : '';
    return `D${n}${extra}`;
  }
  return p.label;
}

const UNO_PINS = [
  ...UNO_TOP.map((p) => ({ id: p.id, name: unoPinName(p), x: p.x, y: 0 })),
  ...UNO_BOTTOM.map((p) => ({ id: p.id, name: unoPinName(p), x: p.x, y: UNO_ART.rows })),
];

/** Nano header pads that are real pins (A6, A7 and RST are drawn only, see art/nano.ts). */
const NANO_PINS = [...NANO_LEFT, ...NANO_RIGHT].flatMap((p) => {
  if (p.id === undefined) return [];
  const n = /^d\d+$/.test(p.id) ? Number(p.id.slice(1)) : -1;
  const extra = n === 13 ? ' (LED L)' : n === 0 ? ' (RX)' : n === 1 ? ' (TX)' : [3, 5, 6, 9, 10, 11].includes(n) ? ' (PWM)' : '';
  return [{ id: p.id, name: n >= 0 ? `D${n}${extra}` : p.label, x: p.x, y: p.y }];
});

/** Pico header pads that are real pins (3V3_EN and RUN are drawn only, see art/pico.ts). */
const PICO_PINS = [...PICO_LEFT, ...PICO_RIGHT].flatMap((p) => {
  if (p.id === undefined) return [];
  const gpio = /^gp(\d+)$/.exec(p.id);
  const name = gpio ? `GP${gpio[1]}` : p.id === 'adc_vref' ? 'ADC_VREF (fixed 3.3 V in the simulator)' : p.label;
  const extra = gpio && ['26', '27', '28'].includes(gpio[1]) ? ` (ADC${Number(gpio[1]) - 26})` : gpio?.[1] === '0' ? ' (UART0 TX)' : gpio?.[1] === '1' ? ' (UART0 RX)' : '';
  return [{ id: p.id, name: `${name}${extra}`, x: p.x, y: p.y }];
});

/** TO-92 transistors (BC547, BC557): C B E, left to right, flat face to the front. */
const TO92_PINS: readonly PinDef[] = [
  { id: 'c', name: 'Collector', x: 1, y: 4 }, { id: 'b', name: 'Base', x: 2, y: 4 },
  { id: 'e', name: 'Emitter', x: 3, y: 4 },
];

/** TO-247 N-IGBT: G C E, left to right seen from the front. */
const TO247_N_PINS: readonly PinDef[] = [
  { id: 'g', name: 'Gate', x: 1, y: 8 }, { id: 'c', name: 'Collector', x: 2, y: 8 }, { id: 'e', name: 'Emitter', x: 3, y: 8 },
];

/**
 * TO-247 P-IGBT: G E C. The P part is the N part's complement, so its
 * positive side (the emitter) takes the middle lead where the N part has
 * its collector.
 */
const TO247_P_PINS: readonly PinDef[] = [
  { id: 'g', name: 'Gate', x: 1, y: 8 }, { id: 'e', name: 'Emitter', x: 2, y: 8 }, { id: 'c', name: 'Collector', x: 3, y: 8 },
];

/** TO-220 MOSFETs: G D S, left to right seen from the front (the tab is the drain too). */
const TO220_PINS: readonly PinDef[] = [
  { id: 'g', name: 'Gate', x: 1, y: 7 }, { id: 'd', name: 'Drain', x: 2, y: 7 }, { id: 's', name: 'Source', x: 3, y: 7 },
];

// Which parts can be mirrored (`mirrorable: true`): only those whose mirror
// image cannot be had by rotating, judged by where the pins are:
//   led, bjt, pnp, nmos, pmos, pot, - pins in a row along one edge; a mirror
//   igbt, pigbt, rgbled               swaps the outer legs (anode/cathode, C/E,
//                                     G/S, G/E or G/C, the pot's ends, the RGB
//                                     LED's red and blue).
//   battery9v                       - both terminals on the right edge; a
//                                     mirror puts + below -, no turn does that.
// Not mirrorable: battery, ground, resistor, capacitor, ecap, inductor, diode,
// switch, button (pins on the box's centre line, or the button's linked
// pairs, so a mirror equals a 180-degree turn or nothing), the boards (a
// mirrored board does not exist) and ICs such as the DIP-8 halfdriver, 555 and op-amp (its
// mirror image is the chip upside down, which nobody places).
//   gate-and, -nand, -or, -nor,     - inputs A, B above and below the centre
//   -xor, -xnor                       line: a vertical mirror swaps them, no
//                                     turn does (gateparts.ts). NOT / BUFFER
//                                     have theirs on the centre line: not mirrorable.
// Not mirrorable either: zener, schottky, ldr, ntc, buzzer (two pins on the centre
// line) and the 7-segment display (two pin rows like a DIP); see basicparts.ts.
// A new polarized part with an asymmetric pin
// layout sets `mirrorable: true`. In a mixed group flip the others only move
// (see flip.ts).
export const PARTS: readonly PartType[] = [
  {
    id: 'battery', name: 'Battery (AA)', ...BATTERY_ART,
    pins: [{ id: 'neg', name: '−', x: 0, y: 1 }, { id: 'pos', name: '+', x: 6, y: 1 }],
    sim: () => ({ kind: 'battery', volts: 1.5, rInternal: 0.2 }),
  },
  {
    id: 'battery9v', name: 'Battery (9 V)', ...BATTERY_9V_ART, mirrorable: true,
    pins: [{ id: 'pos', name: '+', x: 5, y: 1 }, { id: 'neg', name: '−', x: 5, y: 2 }],
    sim: () => ({ kind: 'battery', volts: 9, rInternal: 1.5 }),
  },
  {
    id: 'psu', name: 'Power supply (programmable)', ...PSU_ART, mirrorable: true,
    pins: [{ id: 'pos', name: '+', x: 6, y: 1 }, { id: 'neg', name: '−', x: 6, y: 3 }],
    defaults: { value: DEFAULT_PSU_VOLTS, limit: DEFAULT_PSU_LIMIT },
    value: { label: 'Voltage', unit: 'V', min: 0, max: PSU_MAX_VOLTS },
    // A bench supply with a current limit (sim/supply.ts): the set voltage behind 50 mohm up to the limit, then constant current.
    fields: [{ key: 'limit', label: 'Current limit', unit: 'A', min: PSU_MIN_AMPS, max: PSU_MAX_AMPS }],
    overlay: (ctx, _s, r) => {
      if (r) drawPsuLamp(ctx, (r.volts?.cc ?? 0) >= 0.5);
    },
    variant: (s) => ((s.value ?? DEFAULT_PSU_VOLTS) === DEFAULT_PSU_VOLTS ? null : { key: psuLabel(s.value ?? DEFAULT_PSU_VOLTS), svg: psuSvg(s.value ?? DEFAULT_PSU_VOLTS) }),
    sim: (s) => ({ kind: 'supply', volts: s.value ?? DEFAULT_PSU_VOLTS, limit: s.limit ?? DEFAULT_PSU_LIMIT }),
  },
  {
    id: 'siggen', name: 'Function generator', ...SIGGEN_ART, mirrorable: true,
    pins: [{ id: 'pos', name: '+', x: 6, y: 1 }, { id: 'neg', name: '−', x: 6, y: 3 }],
    defaults: { value: DEFAULT_SIGGEN.freq, wave: DEFAULT_SIGGEN.wave, amp: DEFAULT_SIGGEN.amp, offset: DEFAULT_SIGGEN.offset, duty: DEFAULT_SIGGEN.duty },
    value: { label: 'Frequency', unit: 'Hz', min: SIGNAL_MIN_HZ, max: SIGNAL_MAX_HZ },
    fields: [
      { key: 'wave', label: 'Waveform', unit: '', min: 0, max: 0, choices: SIGNAL_WAVES },
      { key: 'amp', label: 'Amplitude (peak)', unit: 'V', min: 0, max: 100 },
      { key: 'offset', label: 'Offset', unit: 'V', min: -100, max: 100 },
      { key: 'duty', label: 'Duty (square)', unit: '', min: 0.01, max: 0.99 },
    ],
    variant: (s) => {
      const g = siggenSettings(s);
      return g.wave === DEFAULT_SIGGEN.wave && g.freq === DEFAULT_SIGGEN.freq ? null : { key: `${g.wave}-${g.freq}`, svg: siggenSvg(g.wave, g.freq) };
    },
    sim: (s) => {
      const g = siggenSettings(s);
      return { kind: 'signal', wave: g.wave, freq: g.freq, amp: g.amp, offset: g.offset, duty: g.duty, rOut: SIGNAL_OUT_OHMS };
    },
  },
  MOTOR_PART,
  {
    id: 'relay', name: 'Relay (SPDT)', ...RELAY_ART, mirrorable: true,
    pins: [
      { id: 'coil1', name: 'Coil 1', x: 0, y: 1 }, { id: 'coil2', name: 'Coil 2', x: 0, y: 3 },
      { id: 'nc', name: 'NC (normally closed)', x: 6, y: 1 }, { id: 'com', name: 'COM (common)', x: 6, y: 2 },
      { id: 'no', name: 'NO (normally open)', x: 6, y: 3 },
    ],
    defaults: { value: RELAY_DEFAULT_VOLTS },
    // The nominal coil voltage picks the winding (3, 5, 6, 9, 12 or 24 V; see sim/relay.ts).
    value: { label: 'Coil voltage', unit: 'V', min: RELAY_COIL_VOLTS[0], max: RELAY_COIL_VOLTS[RELAY_COIL_VOLTS.length - 1], options: RELAY_COIL_VOLTS },
    catalog: { file: 'relays.json', label: 'relay', keys: ['value', 'coilOhms', 'pullVolts', 'releaseVolts'] },
    fields: [
      { key: 'coilOhms', label: 'Coil resistance', unit: 'Ω', min: 0.001, max: 1e6, defaultValue: (s) => relayDefaults(s).coilOhms },
      { key: 'pullVolts', label: 'Pull-in voltage', unit: 'V', min: 0.001, max: 1000, defaultValue: (s) => relayDefaults(s).pullVolts },
      { key: 'releaseVolts', label: 'Release voltage', unit: 'V', min: 0.001, max: 1000, defaultValue: (s) => relayDefaults(s).releaseVolts },
    ],
    validateSettings: (s) => {
      const { pullVolts, releaseVolts } = relayCoilSettings(s.value ?? RELAY_DEFAULT_VOLTS, s);
      return releaseVolts < pullVolts ? null : 'Release voltage must be lower than pull-in voltage.';
    },
    // Coil above 1.3 x nominal warns, above 2 x burns; contacts above 3 A warn, above 10 A burn.
    warnWhen: relayWarning,
    burnWhen: relayBurn,
    variant: (s) => {
      const v = s.value ?? RELAY_DEFAULT_VOLTS;
      if (s.burned) return { key: `burned-${v}`, svg: relaySvg(v, true) };
      return v === RELAY_DEFAULT_VOLTS ? null : { key: `v${v}`, svg: relaySvg(v) };
    },
    overlay: (ctx, s, r) => {
      if (!s.burned && r) drawRelayContacts(ctx, (r.volts?.['logic.on'] ?? 0) >= 0.5);
    },
    sim: (s) => (s.burned ? { kind: 'open' } : relayModel(s.value ?? RELAY_DEFAULT_VOLTS, s)),
  },
  {
    id: 'ground', name: 'Ground', ...GROUND_ART,
    pins: [{ id: 'gnd', name: 'GND', x: 1, y: 0 }],
    sim: () => ({ kind: 'ground' }),
  },
  {
    id: 'resistor', name: 'Resistor', ...RESISTOR_ART,
    pins: [{ id: 'a', name: '1', x: 0, y: 1 }, { id: 'b', name: '2', x: 4, y: 1 }],
    defaults: { value: DEFAULT_OHMS },
    value: { label: 'Resistance', unit: 'Ω', min: 1, max: 10e6 },
    fields: [POWER_FIELD],
    catalog: { file: 'resistors.json', label: 'resistor', keys: ['value', 'ratedWatts'] },
    variant: (s) => resistorArt(s.value ?? DEFAULT_OHMS),
    sim: (s) => ({ kind: 'resistor', ohms: s.value ?? DEFAULT_OHMS,
      ...(s.ratedWatts === undefined ? {} : { ratedWatts: s.ratedWatts }) }),
  },
  {
    id: 'capacitor', name: 'Capacitor', ...CAPACITOR_ART,
    pins: [{ id: 'a', name: '1', x: 0, y: 1 }, { id: 'b', name: '2', x: 4, y: 1 }],
    defaults: { value: DEFAULT_FARADS },
    value: { label: 'Capacitance', unit: 'F', min: 1e-12, max: 1 },
    fields: [RATED_FIELD],
    catalog: { file: 'capacitors.json', label: 'capacitor', keys: ['value', 'volts'] },
    readout: reactiveReadout,
    warnWhen: (r, s) => warnText(capStress(r, s)),
    burnWhen: (r, s) => burnText(capStress(r, s)),
    // The rating printed on the body; burned: charred and open, like the electrolytic.
    variant: (s) => (s.burned || ratedOf(s, CAP_RATED_VOLTS) !== CAP_RATED_VOLTS ? capacitorArt(ratedOf(s, CAP_RATED_VOLTS), s.burned === true) : null),
    sim: (s) => (s.burned ? { kind: 'open' } : { kind: 'capacitor', farads: s.value ?? DEFAULT_FARADS, esr: REACTIVE_SERIES_OHMS, ratedVolts: ratedOf(s, CAP_RATED_VOLTS) }),
  },
  {
    // Polarized: pos (+) and neg (\u2212) on the centre line, so a 180-degree turn swaps them (not mirrorable).
    id: 'ecap', name: 'Electrolytic capacitor', ...ECAP_ART,
    pins: [{ id: 'pos', name: 'Positive (+)', x: 0, y: 1 }, { id: 'neg', name: 'Negative (\u2212, stripe)', x: 4, y: 1 }],
    defaults: { value: DEFAULT_ECAP_FARADS },
    value: { label: 'Capacitance', unit: 'F', min: 1e-12, max: 1 },
    fields: [RATED_FIELD],
    catalog: { file: 'electrolytic-capacitors.json', label: 'electrolytic capacitor', keys: ['value', 'volts'] },
    readout: ecapReadout,
    warnWhen: (r, s) => warnText(ecapStress(r, s)),
    burnWhen: (r, s) => burnText(ecapStress(r, s)),
    // Burned: open (a vented can holds no charge and conducts nothing), like the LED.
    variant: (s) => (s.burned || ratedOf(s, ECAP_RATED_VOLTS) !== ECAP_RATED_VOLTS ? ecapArt(ratedOf(s, ECAP_RATED_VOLTS), s.burned === true) : null),
    sim: (s) => {
      if (s.burned) return { kind: 'open' };
      const farads = s.value ?? DEFAULT_ECAP_FARADS;
      return { kind: 'capacitor', farads, esr: ecapEsr(farads), polarized: true, ratedVolts: ratedOf(s, ECAP_RATED_VOLTS) };
    },
  },
  {
    id: 'inductor', name: 'Inductor', ...INDUCTOR_ART,
    pins: [{ id: 'a', name: '1', x: 0, y: 1 }, { id: 'b', name: '2', x: 4, y: 1 }],
    defaults: { value: DEFAULT_HENRIES },
    value: { label: 'Inductance', unit: 'H', min: 1e-9, max: 100 },
    fields: [{ key: 'dcr', label: 'Winding resistance', unit: 'Ω', min: 0, max: 10_000, defaultValue: () => REACTIVE_SERIES_OHMS }],
    catalog: { file: 'inductors.json', label: 'inductor', keys: ['value', 'dcr'] },
    readout: reactiveReadout,
    sim: (s) => ({ kind: 'inductor', henries: s.value ?? DEFAULT_HENRIES, dcr: s.dcr ?? REACTIVE_SERIES_OHMS }),
  },
  {
    id: 'led', name: 'LED', ...LED_ART, mirrorable: true,
    pins: [{ id: 'cathode', name: 'Cathode (−)', x: 1, y: 4 }, { id: 'anode', name: 'Anode (+)', x: 2, y: 4 }],
    warnAbove: LED_WARN_AMPS,
    burnAbove: 0.1,
    colorable: true,
    variant: (s) => {
      if (s.burned) return { key: 'burned', svg: LED_BURNED_SVG };
      const hs = isLedColor(s.color) ? ledColorOf(s.color) : null;
      return hs ? { key: `color:${s.color}`, svg: ledColorSvg(hs) } : null;
    },
    overlay: (ctx, s, r) => {
      if (!s.burned && r) drawLedGlow(ctx, ledBrightness(r.current), isLedColor(s.color) ? ledColorOf(s.color) : undefined);
    },
    sim: (s) => (s.burned ? { kind: 'open' } : ledModelOf(s.color)),
  },
  // Photoresistor, active buzzer, 7-segment display: see basicparts.ts.
  ...OUTPUT_SENSOR_PARTS,
  {
    id: 'switch', name: 'Toggle switch', ...TOGGLE_ART,
    pins: [{ id: 'a', name: '1', x: 0, y: 1 }, { id: 'b', name: '2', x: 4, y: 1 }],
    fields: [contactRatingField(1)],
    catalog: { file: 'toggle-switches.json', label: 'toggle switch', keys: ['contactAmps'] },
    defaults: { closed: false },
    control: 'toggle',
    variant: (s) => (s.closed ? { key: 'on', svg: TOGGLE_ON_SVG } : null),
    sim: (s) => ({ kind: 'switch', closed: s.closed === true,
      ...(s.contactAmps === undefined ? {} : { ratedContactAmps: s.contactAmps }) }),
  },
  {
    id: 'button', name: 'Push button', ...PUSH_BUTTON_ART,
    pins: [
      { id: 'a', name: '1a', x: 0, y: 1 }, { id: 'a2', name: '1b', x: 4, y: 1 },
      { id: 'b', name: '2a', x: 0, y: 2 }, { id: 'b2', name: '2b', x: 4, y: 2 },
    ],
    links: [['a', 'a2'], ['b', 'b2']],
    fields: [contactRatingField(1)],
    catalog: { file: 'push-buttons.json', label: 'push button', keys: ['contactAmps'] },
    defaults: { closed: false },
    control: 'momentary',
    variant: (s) => (s.closed ? { key: 'down', svg: PUSH_BUTTON_PRESSED_SVG } : null),
    sim: (s) => ({ kind: 'switch', closed: s.closed === true,
      ...(s.contactAmps === undefined ? {} : { ratedContactAmps: s.contactAmps }) }),
  },
  {
    id: 'pot', name: 'Potentiometer', ...POT_ART, mirrorable: true,
    pins: [{ id: 'a', name: '1', x: 1, y: 4 }, { id: 'w', name: 'Wiper', x: 2, y: 4 }, { id: 'b', name: '3', x: 3, y: 4 }],
    defaults: { value: DEFAULT_POT_OHMS, position: 0.5 },
    value: { label: 'Resistance', unit: 'Ω', min: 10, max: 10e6 },
    fields: [POWER_FIELD],
    catalog: { file: 'potentiometers.json', label: 'potentiometer', keys: ['value', 'ratedWatts'] },
    control: 'knob',
    knob: { x: POT_KNOB.x / ART_CELL, y: POT_KNOB.y / ART_CELL, r: POT_KNOB.r / ART_CELL },
    overlay: (ctx, s) => drawPotPointer(ctx, s.position ?? 0.5),
    sim: (s) => ({ kind: 'pot', ohms: s.value ?? DEFAULT_POT_OHMS, position: s.position ?? 0.5,
      ...(s.ratedWatts === undefined ? {} : { ratedWatts: s.ratedWatts }) }),
  },
  {
    // Pin ids are the diode model's, like the LED's; the band marks the cathode.
    id: 'diode', name: 'Diode (1N4148)', ...DIODE_ART,
    pins: [{ id: 'anode', name: 'Anode (+)', x: 0, y: 1 }, { id: 'cathode', name: 'Cathode (−, band)', x: 4, y: 1 }],
    fields: DIODE_FIELDS,
    catalog: DIODE_CATALOGS.diode,
    readout: diodeReadout,
    sim: diodeModel,
  },
  {
    // The id stays 'bjt' (saved projects use it).
    id: 'bjt', name: 'NPN transistor (BC547)', ...TRANSISTOR_ART, mirrorable: true,
    pins: TO92_PINS,
    variant: (s) => transistorArt(s.partPreset, REVERSED_BJT_PRESETS.has(s.partPreset ?? '')),
    ...bjtEditor('npn-transistors.json', 'NPN transistor', BC547, 45),
  },
  {
    id: 'pnp', name: 'PNP transistor (BC557)', ...PNP_ART, mirrorable: true,
    pins: TO92_PINS,
    readout: pnpReadout,
    variant: (s) => transistorArt(s.partPreset, REVERSED_BJT_PRESETS.has(s.partPreset ?? '')),
    ...bjtEditor('pnp-transistors.json', 'PNP transistor', BC557, 45),
  },
  {
    id: 'nmos', name: 'N-MOSFET (logic level)', ...NMOS_ART, mirrorable: true,
    pins: TO220_PINS,
    readout: (r) => mosfetReadout(r, 1),
    variant: (s) => mosfetArt(s.partPreset),
    ...mosfetEditor('n-mosfets.json', 'N-MOSFET', LOGIC_NMOS, 55, 47, 16),
  },
  {
    id: 'pmos', name: 'P-MOSFET', ...PMOS_ART, mirrorable: true,
    pins: TO220_PINS,
    readout: (r) => mosfetReadout(r, -1),
    variant: (s) => mosfetArt(s.partPreset),
    ...mosfetEditor('p-mosfets.json', 'P-MOSFET', POWER_PMOS, 100, 23, 20),
  },
  {
    // One part with its own model (MOSFET + PNP inside), so the legs cannot be swapped.
    id: 'igbt', name: 'IGBT (N-channel)', ...IGBT_ART, mirrorable: true,
    pins: TO247_N_PINS,
    readout: (r) => igbtReadout(r, 1),
    warnWhen: (r, s) => warnText(igbtPartStress(r, 1, s)),
    burnWhen: (r, s) => burnText(igbtPartStress(r, 1, s)),
    variant: (s) => igbtArt(s.partPreset, false, s.burned === true) ?? (s.burned ? { key: 'burned', svg: IGBT_BURNED_SVG } : null),
    ...igbtEditor('n-igbts.json', 'IGBT (N-channel)', GENERIC_IGBT),
  },
  {
    id: 'pigbt', name: 'IGBT (P-channel)', ...PIGBT_ART, mirrorable: true,
    pins: TO247_P_PINS,
    readout: (r) => igbtReadout(r, -1),
    warnWhen: (r, s) => warnText(igbtPartStress(r, -1, s)),
    burnWhen: (r, s) => burnText(igbtPartStress(r, -1, s)),
    variant: (s) => igbtArt(s.partPreset, true, s.burned === true) ?? (s.burned ? { key: 'burned', svg: PIGBT_BURNED_SVG } : null),
    ...igbtEditor('p-igbts.json', 'IGBT (P-channel)', GENERIC_PIGBT),
  },
  // Zener and Schottky diodes: see basicparts.ts.
  ...DIODE_FAMILY_PARTS,
  {
    // Behavioural model (sim/driver.ts). SD is active low: tie it high to run.
    // Not mirrorable: a mirrored DIP would be the chip upside down (turns cover every real placement).
    id: 'halfdriver', name: 'Half-bridge driver (IR2104-like)', ...DRIVER_ART,
    pins: DRIVER_PIN_POINTS,
    readout: driverReadout,
    warnWhen: (r) => {
      const st = driverStress(r.volts?.vcc ?? r.voltage);
      return st.level === 'ok' ? null : st.reason;
    },
    burnWhen: (r) => {
      const st = driverStress(r.volts?.vcc ?? r.voltage);
      return st.level === 'burn' ? st.reason : null;
    },
    variant: (s) => (s.burned ? { key: 'burned', svg: DRIVER_BURNED_SVG } : null),
    sim: (s) => (s.burned ? { kind: 'open' } : { kind: 'halfdriver' }),
  },
  // 555 timer and dual op-amp: see icparts.ts.
  ...IC_PARTS,
  // I2C EEPROM and 74HC595 shift register: see buschipparts.ts.
  ...BUS_CHIP_PARTS,
  // AC supply, mains outlet, transformer and light bulbs: see acparts.ts.
  ...AC_PARTS,
  // Ideal logic gates (no supply pins): gate-not ... gate-xnor, see gateparts.ts.
  ...GATE_PARTS,
  {
    id: 'uno', name: 'Uno', ...UNO_ART,
    pins: UNO_PINS,
    links: [['gnd', 'gnd2'], ['gnd', 'gnd3']],
    board: UNO_SPEC,
    resetButton: { x: UNO_RESET.x / ART_CELL, y: UNO_RESET.y / ART_CELL, w: UNO_RESET.w / ART_CELL, h: UNO_RESET.h / ART_CELL },
    // 'hex': compiled firmware (Intel HEX text), run by the board (see src/build/firmware.ts).
    sourceExtensions: ['ino', 'cpp', 'c', 'h', 'hpp', 'txt', 'md', 'hex'],
    // io pins are filled in by the mixed-signal bridge (src/mcu/mixedsignal.ts).
    sim: () => ({ kind: 'board', rails: { ...UNO_SPEC.electrical.rails }, io: {} }),
    overlay: (ctx, _s, r) => drawUnoLeds(ctx, (r?.volts?.d13 ?? 0) / UNO_SPEC.electrical.vcc, r !== undefined),
  },
  {
    id: 'nano', name: 'Nano', ...NANO_ART,
    pins: NANO_PINS,
    links: [['gnd', 'gnd2']],
    board: NANO_SPEC,
    resetButton: { x: NANO_RESET.x / ART_CELL, y: NANO_RESET.y / ART_CELL, w: NANO_RESET.w / ART_CELL, h: NANO_RESET.h / ART_CELL },
    sourceExtensions: ['ino', 'cpp', 'c', 'h', 'hpp', 'txt', 'md', 'hex'],
    sim: () => ({ kind: 'board', rails: { ...NANO_SPEC.electrical.rails }, io: {} }),
    overlay: (ctx, _s, r) => drawNanoLeds(ctx, (r?.volts?.d13 ?? 0) / NANO_SPEC.electrical.vcc, r !== undefined),
  },
  {
    // Runs MicroPython from the board's .py files (see src/build/micropython.ts); no reset button on the art, use the toolbar.
    id: 'pico', name: 'Pico', ...PICO_ART,
    pins: PICO_PINS,
    links: PICO_GROUNDS.slice(1).map((g) => ['gnd', g] as [string, string]),
    board: PICO_SPEC,
    sourceExtensions: ['py', 'txt', 'json', 'csv', 'md'],
    sim: () => ({ kind: 'board', rails: { ...PICO_SPEC.electrical.rails }, io: {} }),
    overlay: (ctx, _s, r) => drawPicoLeds(ctx, (r?.volts?.gp25 ?? 0) / PICO_SPEC.electrical.vcc, r !== undefined),
  },
];

/**
 * The rating table (sim/specs.ts) applied to every part type with a row:
 * warnWhen / burnWhen read it (after any rule of the type's own), and a
 * burned part is an open circuit, like the LED. So rating a part type needs
 * only its row in the table.
 */
function applySpecs(type: PartType): void {
  const sim = type.sim;
  if (!partSpec(type.id) || !sim) return;
  const own = { warn: type.warnWhen, burn: type.burnWhen };
  const stress = (r: PartResult, s: PartState): Stress => specStress(type.id, r, sim(s));
  type.warnWhen = (r, s) => own.warn?.(r, s) ?? warnText(stress(r, s));
  type.burnWhen = (r, s) => own.burn?.(r, s) ?? burnText(stress(r, s));
  type.sim = (s) => (s.burned ? { kind: 'open' } : sim(s));
}

for (const type of PARTS) applySpecs(type);

export function getPart(id: string): PartType | undefined {
  return PARTS.find((p) => p.id === id);
}

export function hasPartSettings(type: PartType | undefined): boolean {
  return Boolean(type?.value || type?.fields?.length || type?.colorable || type?.catalog);
}

export function placedPartName(type: PartType, state: PartState | undefined, translate = (name: string): string => name): string {
  const preset = partPresetName(type, state);
  const name = translate(type.name);
  return preset ? `${name.split(' (')[0]} (${preset})` : name;
}

/** True when placed parts of this type can be mirrored (PartType.mirrorable, default false). */
export function canMirror(type: PartType): boolean {
  return type.mirrorable === true && type.board === undefined;
}

/** What the labels of a placed board are made from. */
interface BoardLike {
  typeId: string;
  boardId?: string;
  state?: PartState;
}

/**
 * Default name of a placed board, e.g. "Uno #2" for the board folder
 * "uno-2": the type name and the counter of its boardId, which never changes
 * (also across saving) and is what the board's folder is called.
 */
export function defaultBoardLabel(part: BoardLike): string {
  const name = getPart(part.typeId)?.name ?? 'Board';
  const parsed = part.boardId === undefined ? null : parseBoardId(part.boardId);
  return parsed ? `${name} #${parsed.n}` : name;
}

/** The user's name for a board, or undefined when it has none. */
export function customBoardName(part: BoardLike): string | undefined {
  const name = part.state?.name;
  return typeof name === 'string' && name !== '' ? name : undefined;
}

/** Short name of a placed board: the user's name when set, else the default label. */
export function boardLabel(part: BoardLike): string {
  return customBoardName(part) ?? defaultBoardLabel(part);
}

/** Like boardLabel, plus the folder id when the name is the user's ("Blinker (uno-1)"), so equal names can be told apart. */
export function boardLabelWithId(part: BoardLike): string {
  const custom = customBoardName(part);
  return custom !== undefined && part.boardId !== undefined ? `${custom} (${part.boardId})` : boardLabel(part);
}
