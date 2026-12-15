import { svgDoc, type PartArt } from './common';
import { fitMarking } from './marking';

// Small-signal transistor in a TO-92 package, flat face towards the viewer,
// round back visible from slightly above. The three legs leave the body
// close together and are formed out to a 1-cell pitch.
// 4 x 4 cells; legs end at (20, 80), (40, 80) and (60, 80).

const LEGS = ['M28 50V61L20 69V80', 'M40 50V80', 'M52 50V61L60 69V80'];

const defs = `
<linearGradient id="face" x1="0" y1="0" x2="1" y2="0">
  <stop offset="0" stop-color="#2c2c31"/>
  <stop offset=".12" stop-color="#3b3b42"/>
  <stop offset=".5" stop-color="#232327"/>
  <stop offset="1" stop-color="#141416"/>
</linearGradient>
<linearGradient id="top" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#2a2a2f"/>
  <stop offset="1" stop-color="#4d4d55"/>
</linearGradient>`;

const legs = LEGS.map(
  (d) =>
    `<path d="${d}" fill="none" stroke="#6f757c" stroke-width="2.6" stroke-linejoin="round"/>` +
    `<path d="${d}" fill="none" stroke="#eef0f2" stroke-width="1" stroke-linejoin="round"/>`,
).join('');

/**
 * A TO-92 transistor with its type marking and a second line (batch code).
 * `mirrored`: the part is drawn flipped (E-B-C), so the print is mirrored
 * here to read the right way round on screen.
 */
function to92(marking: string, code: string | null, size = 7.5, mirrored = false): string {
  const body = `
${legs}
<path d="M16 16A24 9 0 0 1 64 16Z" fill="url(#top)"/>
<path d="M16 16H64V51Q64 53.5 61.5 53.5H18.5Q16 53.5 16 51Z" fill="url(#face)"/>
<path d="M16.4 16.4H63.6" stroke="#6c6c75" stroke-width=".8"/>
<path d="M16 16A24 9 0 0 1 64 16" fill="none" stroke="#000" stroke-opacity=".5" stroke-width=".7"/>
<path d="M16 16H64V51Q64 53.5 61.5 53.5H18.5Q16 53.5 16 51Z" fill="none" stroke="#000" stroke-opacity=".5" stroke-width=".7"/>
<g font-family="Arial, Helvetica, sans-serif" fill="#b4b7bd" text-anchor="middle"${mirrored ? ' transform="translate(80 0) scale(-1 1)"' : ''}>
  <text x="40" y="${code === null ? 34 : 30}" font-size="${size}" font-weight="bold">${marking}</text>${code === null ? '' : `
  <text x="40" y="39" font-size="5.5" fill-opacity=".8">${code}</text>`}
</g>
<circle cx="40" cy="46.5" r="2.2" fill="#000" fill-opacity=".25"/>`;
  return svgDoc(4, 4, defs, body);
}

/** BC547 NPN. */
export const TRANSISTOR_ART: PartArt = { cols: 4, rows: 4, svg: to92('BC547', 'B 331') };
/** BC557 PNP: same package and pinout (C B E), different marking. */
export const PNP_ART: PartArt = { cols: 4, rows: 4, svg: to92('BC557', 'B 342') };

/** Widest print on the face (the face is 48 wide). */
const FACE_WIDTH = 40;
const cache = new Map<string, string>();
/**
 * The package printed with a chosen part number (cached per name), or null
 * when it does not fit the face (the default marking stays). `mirrored` for
 * a part whose preset is wired E-B-C: the drawing gets flipped on screen.
 */
export function transistorArt(name: string | undefined, mirrored = false): { key: string; svg: string } | null {
  const size = name === undefined ? null : fitMarking(name, FACE_WIDTH, 7.5, 4.5);
  if (name === undefined || size === null) return null;
  const key = `${mirrored ? 'm' : 'n'}:${name}`;
  let svg = cache.get(key);
  if (!svg) cache.set(key, svg = to92(name, null, size, mirrored));
  return { key, svg };
}
