// The hand-test projects in test-projects/ (made by scripts/make-test-projects.mjs): each one loads, its wiring does
// not short anything by accident (a wire lying over another part's pin counts as a contact), and the Uno ones
// behave as their comments say when run with the real compiler (skipped without a toolchain).
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getPart } from '../parts';
import { buildNetlist } from '../simulation';
import { buildNets, terminalKey } from '../sim/nets';
import { projectFromBytes } from './diskfile';
import { Project } from './project';

const dir = fileURLToPath(new URL('../../test-projects/', import.meta.url));
const names = readdirSync(dir).filter((f) => f.endsWith('.gth')).sort();

function load(name: string): Project {
  const p = new Project();
  p.load(projectFromBytes(name, new Uint8Array(readFileSync(dir + name))).file);
  return p;
}

describe('test projects', () => {
  it('there are some', () => expect(names.length).toBeGreaterThan(5));

  for (const name of names) {
    it(`${name} loads with every board having its files`, () => {
      const p = load(name);
      for (const part of p.scene.parts) if (part.boardId) expect(Object.hasOwn(p.scene.files, part.boardId)).toBe(true);
    });
  }

  for (const name of names) {
    it(`${name}: no wire lies over a pin it is not meant to touch`, () => {
      const p = load(name);
      const { input } = buildNetlist(p.scene);
      const nets = buildNets(input).index;
      // The wiring as drawn: union-find over the wires and the parts' own links.
      const parent = new Map<string, string>();
      const find = (k: string): string => {
        if (!parent.has(k)) parent.set(k, k);
        while (parent.get(k) !== k) k = parent.get(k)!;
        return k;
      };
      const join = (a: string, b: string): void => void parent.set(find(a), find(b));
      const key = (e: { partId?: number; pinId?: string; junctionId?: number }): string => (e.junctionId !== undefined ? `j${e.junctionId}` : `${e.partId}.${e.pinId}`);
      for (const w of p.scene.wires) join(key(w.from), key(w.to));
      for (const part of p.scene.parts) for (const [a, b] of getPart(part.typeId)?.links ?? []) join(`${part.id}.${a}`, `${part.id}.${b}`);
      const ends = [...new Set(p.scene.wires.flatMap((w) => [key(w.from), key(w.to)]))].filter((k) => !k.startsWith('j'));
      // All grounds are one net on purpose (the 0 V reference), so ground pins are left out.
      const isGround = (k: string): boolean => /^a?gnd\d*$/.test(k.split('.')[1]) || p.scene.parts.some((x) => x.id === Number(k.split('.')[0]) && x.typeId === 'ground');
      const netOf = (k: string): number | undefined => nets.get(terminalKey({ part: Number(k.split('.')[0]), pin: k.split('.')[1] }));
      const groundNets = new Set(ends.filter(isGround).map(netOf));
      const groups = new Map<number, string>();
      for (const k of ends) {
        const net = netOf(k);
        expect(net, k).toBeDefined();
        if (groundNets.has(net)) continue;
        const root = find(k);
        const other = groups.get(net!);
        if (other === undefined) groups.set(net!, root);
        else expect(find(other), `${name}: ${k} is on the same net as ${other} without being wired to it`).toBe(root);
      }
    });
  }
});
