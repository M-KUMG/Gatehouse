// The part number printed on a transistor package: sized to fit the face.

/** Width of a bold Arial capital or digit in em, rounded up (W and M are wider, 1 and I narrower). */
const EM = 0.7;

/**
 * Font size that puts `text` inside `width` art units: `max` for short names,
 * smaller for long ones. Null when even `min` would not fit (the caller keeps
 * its default marking then).
 */
export function fitMarking(text: string, width: number, max: number, min: number): number | null {
  if (text.length === 0) return null;
  const size = Math.min(max, Math.floor((width / (text.length * EM)) * 10) / 10);
  return size >= min ? size : null;
}
