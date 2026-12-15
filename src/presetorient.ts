// Leg order of a catalog preset on a placed part: a preset wired the other way
// round (PartPreset.pinout) is the drawn part mirrored. No DOM.

import { flipOrientation, setOrientation, type Orientation } from './model';
import { presetMirrored, type PartPreset } from './partpresets';
import type { PartType } from './parts';

/**
 * The orientation that gives a part the preset's leg order: a reflection
 * (exactly one of mirrorX and mirrorY) when the preset is wired the other way
 * round, none when not. Rotation and the look otherwise stay.
 */
export function orientForPreset(type: PartType, preset: Pick<PartPreset, 'pinout'>, o: Orientation): Orientation {
  if ((o.mirrorX === true) !== (o.mirrorY === true) === presetMirrored(type, preset)) return o;
  // Mirroring on screen across the axis that is the part's local x under this rotation.
  return flipOrientation(o, o.rotation % 180 !== 0 ? 'v' : 'h');
}

/** Orient a placed part for the preset (in place; the caller records the undo step). */
export function applyPresetOrientation(type: PartType, preset: Pick<PartPreset, 'pinout'>, part: Orientation): void {
  if (type.mirrorable) setOrientation(part, orientForPreset(type, preset, part));
}
