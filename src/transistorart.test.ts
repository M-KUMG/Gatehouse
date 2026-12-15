import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fitMarking } from './art/marking';
import { mosfetArt } from './art/to220';
import { igbtArt } from './art/to247';
import { transistorArt } from './art/transistor';
import { Scene } from './model';
import { Project } from './project/project';
import { drawnPinout, presetMirrored, readPartCatalog, type PartPreset } from './partpresets';
import { getPart } from './parts';
import { pinsOf } from './pins';
import { orientForPreset } from './presetorient';
import { readProject } from './project/read';
import { stringifyProject } from './project/format';
import { REVERSED_BJT_PRESETS } from './transistorpresets';

const catalog = (type: string): PartPreset[] =>
  readPartCatalog(JSON.parse(readFileSync(new URL(`../public/part-library/${getPart(type)!.catalog!.file}`, import.meta.url), 'utf8')), getPart(type)!);
const texts = (svg: string): string[] => [...svg.matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]);

describe('transistor artwork follows the preset', () => {
  it('prints the part number and keeps the default look without one', () => {
    expect(texts(getPart('bjt')!.variant!({ partPreset: 'BC337-25' })!.svg)).toContain('BC337-25');
    expect(texts(getPart('nmos')!.variant!({ partPreset: 'IRF540N' })!.svg)).toContain('IRF540N');
    expect(texts(getPart('igbt')!.variant!({ partPreset: 'FGH40N60SMD' })!.svg)).toContain('FGH40N60SMD');
    expect(texts(getPart('pigbt')!.variant!({ partPreset: 'STGW30NC60VD', burned: true })!.svg)).toContain('STGW30NC60VD');
    for (const id of ['bjt', 'pnp', 'nmos', 'pmos']) expect(getPart(id)!.variant!({})).toBeNull();
    for (const id of ['igbt', 'pigbt']) {
      expect(getPart(id)!.variant!({})).toBeNull();
      expect(getPart(id)!.variant!({ burned: true })?.key).toBe('burned');
    }
    expect(texts(getPart('bjt')!.svg)).toEqual(['BC547', 'B 331']);
  });

  it('fits every catalog name and long names on the package face', () => {
    expect(fitMarking('IRFP4668PBF', 64, 11, 6)).toBeLessThanOrEqual(64 / (11 * 0.7));
    expect(fitMarking('STGW20NC60VD', 52, 13, 5)! * 12 * 0.7).toBeLessThanOrEqual(52);
    expect(fitMarking('X'.repeat(40), 40, 7.5, 4.5)).toBeNull();
    for (const id of ['bjt', 'pnp', 'nmos', 'pmos', 'igbt', 'pigbt']) {
      for (const preset of catalog(id)) {
        const look = getPart(id)!.variant!({ partPreset: preset.name });
        if (!look) continue;
        expect(texts(look.svg)).toContain(preset.name);
      }
    }
    // A name that cannot fit keeps the default marking.
    expect(transistorArt('Generic P-channel IGBT')).toBeNull();
    expect(mosfetArt('Z'.repeat(30))).toBeNull();
    expect(igbtArt('Generic P-channel IGBT', true, false)).toBeNull();
    expect(getPart('pigbt')!.variant!({ partPreset: 'Generic P-channel IGBT' })).toBeNull();
  });

  it('mirrors the print of a reversed TO-92 so it reads the right way on screen', () => {
    expect(transistorArt('2N3904', true)!.svg).toContain('scale(-1 1)');
    expect(transistorArt('2N3904')!.svg).not.toContain('scale(-1 1)');
    expect(getPart('bjt')!.variant!({ partPreset: '2N3904' })!.svg).toContain('scale(-1 1)');
  });
});

describe('preset pinout', () => {
  it('lists the seven E-B-C presets and keeps the art set in step with the catalogs', () => {
    const reversed = [...catalog('bjt'), ...catalog('pnp')].filter((p) => presetMirrored(getPart('bjt')!, p)).map((p) => p.name);
    expect(new Set(reversed)).toEqual(REVERSED_BJT_PRESETS);
    expect(reversed).toHaveLength(7);
    for (const id of ['bjt', 'pnp', 'nmos', 'pmos', 'igbt', 'pigbt']) {
      for (const p of catalog(id)) expect(p.hint).not.toMatch(/flip to match/);
    }
    for (const p of [...catalog('bjt'), ...catalog('pnp')]) {
      expect(p.hint).toContain(`${(p.pinout ?? 'CBE').split('').join('-')}`);
    }
  });

  it('validates the pinout field', () => {
    const bjt = getPart('bjt')!;
    const item = { ...JSON.parse(readFileSync(new URL('../public/part-library/npn-transistors.json', import.meta.url), 'utf8'))[0] };
    expect(drawnPinout(bjt)).toBe('CBE');
    expect(readPartCatalog([{ ...item, pinout: 'EBC' }], bjt)[0].pinout).toBe('EBC');
    expect(readPartCatalog([{ ...item, pinout: 'CBE' }], bjt)[0].pinout).toBe('CBE');
    expect(() => readPartCatalog([{ ...item, pinout: 'BCE' }], bjt)).toThrow(/pinout/);
    expect(() => readPartCatalog([{ ...item, pinout: 5 }], bjt)).toThrow(/pinout/);
    expect(readPartCatalog([item], bjt)[0]).not.toHaveProperty('pinout');
  });

  it('sets the mirror for a reversed pinout and clears it for a normal one', () => {
    const bjt = getPart('bjt')!;
    const ebc = { pinout: 'EBC' };
    const plain = { rotation: 0 as const };
    expect(orientForPreset(bjt, ebc, plain)).toEqual({ rotation: 0, mirrorX: true });
    expect(orientForPreset(bjt, {}, { rotation: 0, mirrorX: true })).toEqual({ rotation: 0 });
    expect(orientForPreset(bjt, ebc, { rotation: 0, mirrorX: true })).toEqual({ rotation: 0, mirrorX: true });
    expect(orientForPreset(bjt, { pinout: 'CBE' }, plain)).toBe(plain);
    // Turned parts and a vertical mirror: still exactly one reflection in total.
    expect(orientForPreset(bjt, ebc, { rotation: 90 })).toEqual({ rotation: 90, mirrorX: true });
    expect(orientForPreset(bjt, ebc, { rotation: 0, mirrorY: true })).toEqual({ rotation: 0, mirrorY: true });
    expect(orientForPreset(bjt, {}, { rotation: 0, mirrorY: true })).toEqual({ rotation: 180 });
  });

  it('puts the legs in the real order and keeps pin ids for the readout', () => {
    const scene = new Scene();
    const part = scene.add({ typeId: 'bjt', col: 2, row: 2, rotation: 0 });
    const order = (): string => pinsOf(part).sort((a, b) => a.col - b.col).map((p) => p.ref.pinId).join('');
    expect(order()).toBe('cbe');
    Object.assign(part, orientForPreset(getPart('bjt')!, { pinout: 'EBC' }, part));
    expect(order()).toBe('ebc');
    expect(getPart('bjt')!.pins.find((p) => p.id === 'e')!.name).toBe('Emitter'); // names follow ids, not places
  });

  it('loads older projects and saves the mirror with the project', () => {
    const project = new Project();
    const part = project.scene.add({ typeId: 'bjt', col: 2, row: 2, rotation: 0, state: { partPreset: '2N3904' } });
    Object.assign(part, orientForPreset(getPart('bjt')!, { pinout: 'EBC' }, part));
    const text = stringifyProject(project.serialize());
    expect(readProject(text).parts[0].mirrorX).toBe(true);
    const old = JSON.parse(text);
    delete old.parts[0].mirrorX;
    old.parts[0].state = { partPreset: 'BC547A' };
    expect(readProject(JSON.stringify(old)).parts[0]).not.toHaveProperty('mirrorX');
  });
});
