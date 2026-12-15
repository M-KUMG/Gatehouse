import type { ExtraField, PartType } from './parts';
import type { PresetSetting } from './partpresets';
import { IGBT_RATINGS } from './sim/ratings';
import type { ComponentModel } from './sim/types';

export interface TransistorSettings {
  transistorBeta?: number;
  transistorIs?: number;
  transistorThreshold?: number;
  transistorGain?: number;
  transistorDriftOhms?: number;
  transistorVolts?: number;
  transistorAmps?: number;
  transistorDriveMax?: number;
  transistorPulseAmps?: number;
}

type Bjt = Extract<ComponentModel, { kind: 'npn' | 'pnp' }>;
type Mosfet = Extract<ComponentModel, { kind: 'mosfet' }>;
type Igbt = Extract<ComponentModel, { kind: 'igbt' }>;
type Editor = Pick<PartType, 'defaults' | 'fields' | 'catalog' | 'sim' | 'validateSettings'>;
type NumericField = ExtraField & { key: PresetSetting };

const beta: NumericField = { key: 'transistorBeta', label: 'Forward beta (BF)', unit: '', min: 1, max: 5000 };
const saturation: NumericField = { key: 'transistorIs', label: 'Saturation current', unit: 'A', min: 1e-20, max: 1e-6 };
const threshold: NumericField = { key: 'transistorThreshold', label: 'Gate threshold voltage', unit: 'V', min: 0.01, max: 20 };
const gain: NumericField = { key: 'transistorGain', label: 'Transconductance parameter (KP)', unit: 'A/V²', min: 0.001, max: 10000 };
const drift: NumericField = { key: 'transistorDriftOhms', label: 'Collector series resistance', unit: 'Ω', min: 0, max: 100 };
const voltage: NumericField = { key: 'transistorVolts', label: 'Rated voltage', unit: 'V', min: 0.1, max: 10000 };
const current: NumericField = { key: 'transistorAmps', label: 'Continuous current rating', unit: 'A', min: 0.001, max: 2000 };
const drive: NumericField = { key: 'transistorDriveMax', label: 'Gate voltage limit', unit: 'V', min: 0.1, max: 100 };
const pulse: NumericField = { key: 'transistorPulseAmps', label: 'Pulsed current rating', unit: 'A', min: 0.001, max: 10000 };

function editor(file: string, label: string, fields: readonly NumericField[], defaults: PartType['defaults']): Editor {
  return { fields, defaults, catalog: { file, label, keys: fields.map(({ key }) => key) } };
}

export function igbtRatings(s: TransistorSettings) {
  return {
    vceMax: s.transistorVolts ?? IGBT_RATINGS.vceMax, icCont: s.transistorAmps ?? IGBT_RATINGS.icCont,
    icPulse: s.transistorPulseAmps ?? IGBT_RATINGS.icPulse, vgeMax: s.transistorDriveMax ?? IGBT_RATINGS.vgeMax,
  };
}

export function bjtEditor(file: string, label: string, base: Bjt, volts: number): Editor {
  return {
    ...editor(file, label, [beta, saturation, voltage, current,
      { ...drive, label: 'Reverse base-emitter voltage limit' },
      { key: 'ratedWatts', label: 'Power rating', unit: 'W', min: 0.001, max: 1000 },
    ], { transistorBeta: base.bf, transistorIs: base.is, transistorVolts: volts,
      transistorAmps: 0.1, transistorDriveMax: base.kind === 'npn' ? 6 : 5, ratedWatts: 0.5 }),
    sim: (s) => ({ ...base, bf: s.transistorBeta ?? base.bf, is: s.transistorIs ?? base.is,
      ratings: { voltage: s.transistorVolts, current: s.transistorAmps, drive: s.transistorDriveMax, power: s.ratedWatts } }),
  };
}

export function mosfetEditor(file: string, label: string, base: Mosfet, volts: number, amps: number, gate: number): Editor {
  return {
    ...editor(file, label, [threshold, gain, voltage, current, drive], {
      transistorThreshold: Math.abs(base.vth), transistorGain: base.kp,
      transistorVolts: volts, transistorAmps: amps, transistorDriveMax: gate,
    }),
    sim: (s) => ({ ...base, vth: base.polarity * (s.transistorThreshold ?? Math.abs(base.vth)),
      kp: s.transistorGain ?? base.kp,
      ratings: { voltage: s.transistorVolts, current: s.transistorAmps, drive: s.transistorDriveMax } }),
  };
}

export function igbtEditor(file: string, label: string, base: Igbt): Editor {
  return {
    ...editor(file, label, [threshold, gain, drift, voltage, current, pulse, drive], {
      transistorThreshold: Math.abs(base.vth), transistorGain: base.kp, transistorDriftOhms: base.rc,
      transistorVolts: IGBT_RATINGS.vceMax, transistorAmps: IGBT_RATINGS.icCont,
      transistorPulseAmps: IGBT_RATINGS.icPulse, transistorDriveMax: IGBT_RATINGS.vgeMax,
    }),
    validateSettings: (s) => (s.transistorPulseAmps ?? IGBT_RATINGS.icPulse) < (s.transistorAmps ?? IGBT_RATINGS.icCont)
      ? 'Pulsed current must be at least the continuous current.' : null,
    sim: (s) => s.burned ? { kind: 'open' } : ({
      ...base, vth: base.polarity * (s.transistorThreshold ?? Math.abs(base.vth)),
      kp: s.transistorGain ?? base.kp, rc: s.transistorDriftOhms ?? base.rc,
      ratings: igbtRatings(s),
    }),
  };
}

/**
 * TO-92 presets wired E-B-C (catalog "pinout": "EBC"): their art prints the
 * name mirrored, as the part is placed mirrored. The catalogs are the source
 * (a test compares them).
 */
export const REVERSED_BJT_PRESETS: ReadonlySet<string> = new Set([
  '2N3904', '2N4401', 'PN2222A', '2N5550', '2N3906', '2N4403', '2N5401',
]);
