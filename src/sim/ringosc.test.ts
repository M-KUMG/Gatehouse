// Rings of NOT gates: a pure ring flips once per time step (no propagation delay is modelled, see gates.ts);
// a ring with an RC delay in it oscillates at a rate set by the RC, whatever the step.
import { describe, expect, it } from 'vitest';
import { initialState, solveStep, type ComponentModel, type SimInput, type Terminal, type TransientState } from './index';

const t = (part: number, pin: string): Terminal => ({ part, pin });

function ring(n: number, rc?: { r: number; c: number }): SimInput {
  const components: { id: number; model: ComponentModel }[] = [{ id: 1, model: { kind: 'ground' } }];
  const links: [Terminal, Terminal][] = [];
  for (let i = 0; i < n; i++) components.push({ id: 10 + i, model: { kind: 'gate', fn: 'not', inputs: 1, vcc: 5 } });
  for (let i = 0; i < n; i++) {
    const from = t(10 + i, 'y');
    const to = t(10 + ((i + 1) % n), 'a');
    if (rc && i === 0) {
      components.push({ id: 50, model: { kind: 'resistor', ohms: rc.r } }, { id: 51, model: { kind: 'capacitor', farads: rc.c } });
      links.push([from, t(50, 'a')], [t(50, 'b'), to], [t(51, 'a'), to], [t(51, 'b'), t(1, 'gnd')]);
    } else links.push([from, to]);
  }
  return { components, links };
}

/** Logic levels of the first gate's output after each step. */
function run(input: SimInput, dt: number, seconds: number): string[] {
  let s: TransientState = initialState(input);
  const out: string[] = [];
  for (let k = 0; k < Math.round(seconds / dt); k++) {
    const o = solveStep(input, s, dt);
    s = o.state;
    out.push([10, 11, 12].map((id) => String(o.result.parts[id]?.volts?.['logic.y'] ?? '-')).join(''));
  }
  return out;
}

const edges = (levels: string[]): number => levels.reduce((n, l, i) => n + (i > 0 && l !== levels[i - 1] ? 1 : 0), 0);

describe('rings of NOT gates', () => {
  it('a pure ring of three flips once per step and is deterministic', () => {
    const a = run(ring(3), 1e-6, 30e-6);
    expect(edges(a)).toBeGreaterThanOrEqual(28);
    expect(run(ring(3), 1e-6, 30e-6)).toEqual(a);
  });

  it('a ring of three with an RC delay oscillates at about the same rate for different steps', () => {
    const input = ring(3, { r: 1000, c: 1e-9 });
    const seconds = 20e-6;
    const counts = [1e-8, 1e-7, 5e-7].map((dt) => edges(run(input, dt, seconds)));
    for (const c of counts) expect(c).toBeGreaterThan(8); // it oscillates (period near 1.6 us)
    const ref = counts[0];
    for (const c of counts) expect(Math.abs(c - ref) / ref).toBeLessThan(0.25);
  });
});
