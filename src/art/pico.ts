import { ART_CELL, svgDoc, type PartArt } from './common';
import { glow } from './uno';

// Pico style board seen from above, micro-USB at the top. 9 x 23 cells.
// Two rows of 20 pins, 0.1" pitch (1 cell), 7 cells (0.7") apart, on grid
// points: left column x = 1 (pins 1..20 downwards), right column x = 8
// (pins 40..21 downwards), pin n at y = 2 + n.
//   Left : GP0 GP1 GND GP2..GP5 GND GP6..GP9 GND GP10..GP13 GND GP14 GP15
//   Right: VBUS VSYS GND [3V3_EN] 3V3 ADC_VREF GP28 AGND GP27 GP26 [RUN]
//          GP22 GND GP21..GP18 GND GP17 GP16
// 3V3_EN and RUN are drawn but are not pins (the board's Reset button does
// what RUN does); GP23..GP25 are inside the board: GP25 is the green LED.

const COLS = 9;
const ROWS = 23;
const LEFT_X = 1;
const RIGHT_X = 8;
const Y0 = 2;

export interface PicoPin {
  /** Pin id; undefined for a pad that is drawn but not a pin. */
  id?: string;
  /** What the pad says (the data sheet's name). */
  label: string;
  /** Grid column and row. */
  x: number;
  y: number;
}

const column = (x: number, items: readonly (readonly [string | undefined, string])[]): PicoPin[] =>
  items.map(([id, label], i) => ({ id, label, x, y: Y0 + i }));

const gp = (n: number): [string, string] => [`gp${n}`, `GP${n}`];

export const PICO_LEFT: readonly PicoPin[] = column(LEFT_X, [
  gp(0), gp(1), ['gnd', 'GND'], gp(2), gp(3), gp(4), gp(5), ['gnd2', 'GND'], gp(6), gp(7), gp(8), gp(9),
  ['gnd3', 'GND'], gp(10), gp(11), gp(12), gp(13), ['gnd4', 'GND'], gp(14), gp(15),
]);

export const PICO_RIGHT: readonly PicoPin[] = column(RIGHT_X, [
  ['vbus', 'VBUS'], ['vsys', 'VSYS'], ['gnd5', 'GND'], [undefined, '3V3_EN'], ['3v3', '3V3'], ['adc_vref', 'ADC_VREF'],
  gp(28), ['agnd', 'AGND'], gp(27), gp(26), [undefined, 'RUN'], gp(22), ['gnd6', 'GND'], gp(21), gp(20), gp(19), gp(18),
  ['gnd7', 'GND'], gp(17), gp(16),
]);

/** Every ground pad (they are one net, see the part's links). */
export const PICO_GROUNDS: readonly string[] = ['gnd', 'gnd2', 'gnd3', 'gnd4', 'gnd5', 'gnd6', 'gnd7', 'agnd'];

/** The on-board LEDs, in art units: GP25 (green) and power. */
export const PICO_L_LED = { x: 112, y: 96 };
export const PICO_ON_LED = { x: 112, y: 112 };

function pads(pins: readonly PicoPin[], left: boolean): string {
  return pins
    .map((p) => {
      const x = p.x * ART_CELL;
      const y = p.y * ART_CELL;
      const ring = p.id !== undefined ? 'url(#gold)' : '#6b5a2a';
      const tx = left ? x + 9 : x - 9;
      const small = p.label.length > 4;
      return (
        `<circle cx="${x}" cy="${y}" r="5.2" fill="${ring}" stroke="#050505" stroke-width=".6"/>` +
        `<circle cx="${x}" cy="${y}" r="2.1" fill="#000"/>` +
        `<text x="${tx}" y="${y + 2.3}" font-size="${small ? 5 : 6.2}" text-anchor="${left ? 'start' : 'end'}">${p.label}</text>`
      );
    })
    .join('');
}

function smdLed(x: number, y: number, label: string, color: string): string {
  return `<rect x="${x - 4}" y="${y - 2.6}" width="8" height="5.2" rx=".8" fill="#e9e3d0"/><rect x="${x - 2.4}" y="${y - 2}" width="4.8" height="4" fill="${color}"/>` +
    `<text x="${x + 7}" y="${y + 2.2}" fill="#f2f5f7" font-family="Arial, sans-serif" font-size="5.5" font-weight="700">${label}</text>`;
}

function picoSvg(): string {
  const defs = `
<linearGradient id="pcb" x1="0" y1="0" x2="1" y2="1">
  <stop offset="0" stop-color="#1f7d3e"/><stop offset=".6" stop-color="#176a33"/><stop offset="1" stop-color="#0f5127"/>
</linearGradient>
<linearGradient id="gold" x1="0" y1="0" x2="1" y2="0">
  <stop offset="0" stop-color="#a57d24"/><stop offset=".45" stop-color="#f6dc8a"/><stop offset="1" stop-color="#8d6618"/>
</linearGradient>
<linearGradient id="steel" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#f4f6f8"/><stop offset=".4" stop-color="#c3c8ce"/><stop offset="1" stop-color="#7f858c"/>
</linearGradient>
<linearGradient id="ic" x1="0" y1="0" x2="0" y2="1">
  <stop offset="0" stop-color="#2e2f33"/><stop offset=".5" stop-color="#1b1c1f"/><stop offset="1" stop-color="#111214"/>
</linearGradient>`;

  const left = 8;
  const right = COLS * ART_CELL - 8;
  const top = 24;
  const bottom = 436;
  const legs: string[] = [];
  for (let i = 0; i < 7; i++) {
    const o = 62 + i * 8;
    legs.push(`<rect x="${o}" y="${268}" width="2.4" height="5" fill="url(#gold)"/><rect x="${o}" y="${331}" width="2.4" height="5" fill="url(#gold)"/>`);
    legs.push(`<rect x="${57}" y="${276 + i * 8}" width="5" height="2.4" fill="url(#gold)"/><rect x="${118}" y="${276 + i * 8}" width="5" height="2.4" fill="url(#gold)"/>`);
  }
  const body = `
<path d="M${left} ${top + 6}Q${left} ${top} ${left + 6} ${top}H${right - 6}Q${right} ${top} ${right} ${top + 6}V${bottom - 6}Q${right} ${bottom} ${right - 6} ${bottom}H${left + 6}Q${left} ${bottom} ${left} ${bottom - 6}Z" fill="url(#pcb)" stroke="#07301a" stroke-width="1.2"/>
<g fill="none" stroke="#7fd69a" stroke-opacity=".25" stroke-width="1.3">
  <path d="M60 150V230L70 262"/><path d="M120 150V230L110 262"/><path d="M60 340V380H90"/><path d="M120 340V370"/>
</g>
<rect x="66" y="10" width="48" height="40" rx="2" fill="url(#steel)" stroke="#5c6168" stroke-width="1"/>
<rect x="74" y="12" width="32" height="10" fill="#9aa0a7"/>
<rect x="72" y="26" width="36" height="14" fill="none" stroke="#8a9097" stroke-width=".8"/>
<rect x="64" y="86" width="24" height="16" rx="1.5" fill="url(#steel)" stroke="#5c6168" stroke-width=".8"/>
<rect x="68" y="89" width="16" height="10" rx="1" fill="#e8ecef" stroke="#7f858c" stroke-width=".6"/>
<text x="76" y="112" fill="#f2f5f7" font-family="Arial, sans-serif" font-size="5" font-weight="700" text-anchor="middle">BOOTSEL</text>
${legs.join('')}
<rect x="64" y="274" width="52" height="52" rx="1.5" fill="url(#ic)"/>
<circle cx="70" cy="280" r="1.8" fill="#3a3b40"/>
<text x="90" y="297" fill="#b9bcc2" font-family="Arial, sans-serif" font-size="6" text-anchor="middle">RP2040</text>
<rect x="96" y="196" width="22" height="26" rx="1.5" fill="url(#ic)"/>
<text x="107" y="211" fill="#8d9097" font-family="Arial, sans-serif" font-size="4" text-anchor="middle">FLASH</text>
<rect x="76" y="352" width="28" height="9" rx="4.5" fill="url(#steel)" stroke="#6b7178" stroke-width=".6"/>
<g fill="#f6dc8a"><circle cx="78" cy="410" r="2.6"/><circle cx="90" cy="410" r="2.6"/><circle cx="102" cy="410" r="2.6"/></g>
${smdLed(PICO_L_LED.x - 4, PICO_L_LED.y, 'GP25', '#46d36a')}
${smdLed(PICO_ON_LED.x - 4, PICO_ON_LED.y, 'ON', '#e9534a')}
<text x="90" y="388" fill="#f2f5f7" font-family="Arial, sans-serif" font-size="12" font-weight="700" font-style="italic" text-anchor="middle">PICO</text>
<g fill="#f2f5f7" font-family="Arial, sans-serif" font-weight="700">${pads(PICO_LEFT, true)}${pads(PICO_RIGHT, false)}</g>`;
  return svgDoc(COLS, ROWS, defs, body);
}

export const PICO_ART: PartArt = { cols: COLS, rows: ROWS, svg: picoSvg() };

/** The board's LEDs (canvas in art units): the green one follows GP25, the red one shows power. */
export function drawPicoLeds(ctx: CanvasRenderingContext2D, l: number, on: boolean): void {
  glow(ctx, PICO_L_LED.x - 4, PICO_L_LED.y, '60, 230, 90', Math.min(1, Math.max(0, l)));
  if (on) glow(ctx, PICO_ON_LED.x - 4, PICO_ON_LED.y, '255, 90, 70', 0.75);
}
