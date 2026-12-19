// The Pico as a board of the app: part, files, project round trip, build, and the firmware running in the mixed-signal bridge.
import { describe, expect, it } from 'vitest';
import { MicroPythonCompiler, isMicroPythonBoard } from '../../build/micropython';
import { buildFirmware } from '../../build/registry';
import { EXAMPLES } from '../../examples';
import { Scene } from '../../model';
import { projectFromBytes, projectToGth } from '../../project/diskfile';
import { stringifyProject } from '../../project/format';
import { setBoardClock } from '../../project/boardfiles';
import { Project } from '../../project/project';
import { PICO_MAIN } from '../../project/starters';
import { getPart } from '../../parts';
import { boardParts, buildInput, buildNetlist } from '../../simulation';
import { boardClockHz, formatClock } from '../clock';
import { MixedSignal } from '../mixedsignal';
import { BoardRuntimes } from '../runtime';
import { PICO_IO } from './pico';
import { PICO_SPEC, setPicoAssets } from './spec';
import { loadAssets } from './testharness';

setPicoAssets(loadAssets());

const add = (p: Project, typeId = 'pico') => p.scene.add({ typeId, col: 0, row: 0, rotation: 0 });
const example = (name: string) => EXAMPLES.find((e) => e.name === name)!;

describe('the Pico part', () => {
  it('is a board next to Uno and Nano, with the 40-pin layout', () => {
    const pico = getPart('pico')!;
    expect(pico.board).toBe(PICO_SPEC);
    expect(pico.name).toBe('Pico');
    const ids = pico.pins.map((p) => p.id);
    for (let n = 0; n <= 28; n++) if (n < 23 || n > 25) expect(ids).toContain(`gp${n}`);
    for (const id of ['3v3', 'vsys', 'vbus', 'adc_vref', 'agnd', 'gnd', 'gnd7']) expect(ids).toContain(id);
    // 40 pads: 38 pins + 3V3_EN and RUN (drawn only); GP23..GP25 are inside the board.
    expect(ids.length).toBe(38 - 0 - 0);
    expect(new Set(pico.pins.map((p) => `${p.x},${p.y}`)).size).toBe(ids.length);
    expect(pico.pins.every((p) => p.x >= 0 && p.x <= pico.cols && p.y >= 0 && p.y <= pico.rows)).toBe(true);
    expect(PICO_SPEC.electrical.vcc).toBe(3.3);
    expect(PICO_SPEC.io).toBe(PICO_IO);
  });

  it('gets its own folder id, a main.py starter and a fixed 125 MHz clock', () => {
    const p = new Project();
    const a = add(p);
    expect(a.boardId).toBe('pico-1');
    expect(Object.keys(p.scene.files['pico-1'].files)).toEqual(['main.py']);
    expect(p.scene.files['pico-1'].files['main.py']).toBe(PICO_MAIN);
    expect(boardClockHz(a)).toBe(125_000_000);
    expect(formatClock(boardClockHz(a))).toBe('125 MHz');
    expect(setBoardClock(p, a.id, 16_000_000)).toMatchObject({ ok: false });
    expect(setBoardClock(p, a.id, 125_000_000)).toEqual({ ok: true });
    expect(a.state).toBeUndefined();
    // Uno and Nano are unchanged.
    expect(boardClockHz(add(p, 'uno'))).toBe(16_000_000);
    expect(Object.keys(p.scene.files['uno-1'].files)).toEqual(['main.ino']);
  });

  it('survives save and load as a .gth and as the project folder text', () => {
    const a = new Project();
    a.scene.insert(example('Pico blink').state);
    a.scene.files['pico-1'].files['helper.py'] = 'X = 1\n';
    const first = a.serialize();
    const b = new Project();
    b.load(projectFromBytes('Pico.gth', projectToGth(first)).file);
    expect(b.scene.files['pico-1'].files['helper.py']).toBe('X = 1\n');
    expect(b.scene.parts.find((p) => p.typeId === 'pico')?.boardId).toBe('pico-1');
    expect({ ...b.serialize(), name: '' }).toEqual({ ...first, name: '' });
    const c = new Project();
    c.load(projectFromBytes('Pico.gth', projectToGth(b.serialize())).file);
    expect(stringifyProject(c.serialize())).toBe(stringifyProject(b.serialize()));
    // A new Pico after loading does not reuse the folder id.
    expect(add(b).boardId).toBe('pico-2');
  });
});

describe('the MicroPython build', () => {
  it('starts at the REPL without Python files, warns about what it cannot copy, and packages the rest', async () => {
    const c = new MicroPythonCompiler();
    const none = await c.build({ boardTypeId: 'pico', files: { 'notes.md': 'x' } });
    // No Python at all is fine: the board starts at the REPL (test project 01).
    expect(none).toMatchObject({ ok: true, source: 'micropython' });
    expect(none.ok && none.messages.join(' ')).toMatch(/No main\.py/);
    const r = await c.build({ boardTypeId: 'pico', files: { 'helper.py': 'X=1\n', 'lib/a.py': 'Y=2\n', 'firmware.hex': ':00000001FF' } });
    expect(r.ok).toBe(true);
    if (!r.ok) throw new Error('unreachable');
    expect(r.source).toBe('micropython');
    expect(r.hex).toBe('');
    expect(r.image!.length).toBeGreaterThan(100_000);
    expect(r.messages.join(' ')).toMatch(/lib\/a\.py/);
    expect(r.messages.join(' ')).toMatch(/No main\.py/);
    expect(r.buildMessages!.at(-1)!.message).toMatch(/Python is not checked/);
    expect(isMicroPythonBoard('pico')).toBe(true);
    expect(isMicroPythonBoard('uno')).toBe(false);
  });

  it('goes through the normal entry point, also without any sketch sources', async () => {
    const r = await buildFirmware({ boardTypeId: 'pico', files: { 'main.py': 'print(1)\n' } });
    expect(r).toMatchObject({ ok: true, name: 'main.py', source: 'micropython' });
  });
});

describe('the examples', () => {
  it('load with a Pico, its main.py and wires that exist', () => {
    for (const name of ['Pico blink', 'Pico potentiometer']) {
      const scene = new Scene();
      scene.insert(example(name).state);
      const pico = scene.parts.find((p) => p.typeId === 'pico')!;
      expect(scene.files[pico.boardId!].files['main.py']).toContain('from machine import');
      expect(scene.wires.length).toBe(3);
      const pins = getPart('pico')!.pins.map((p) => p.id);
      for (const w of scene.wires) for (const e of [w.from, w.to]) if ('partId' in e && e.partId === pico.id) expect(pins).toContain(e.pinId);
    }
  });
});

/** Run a board built from the scene's files and put it in a bridge. */
async function start(name: string): Promise<{ scene: Scene; ms: MixedSignal; id: number; rt: BoardRuntimes }> {
  const scene = new Scene();
  scene.insert(example(name).state);
  const rt = new BoardRuntimes((id) => buildInput(scene, id));
  const slots = rt.sync(boardParts(scene));
  await rt.runBoard(slots[0].partId);
  expect(rt.boardRunState(slots[0].partId).state).toBe('running');
  const ms = new MixedSignal();
  ms.setCircuit(buildNetlist(scene).input, slots);
  return { scene, ms, id: slots[0].partId, rt };
}

describe('MicroPython in the mixed-signal bridge', () => {
  it('blinks the wired LED at the right time', async () => {
    const { scene, ms, id, rt } = await start('Pico blink');
    const led = scene.parts.find((p) => p.typeId === 'led')!.id;
    expect(rt.boardRunState(id).firmwareName).toBe('main.py');
    expect(rt.get(id)!.emulator!.clockHz).toBe(125_000_000);
    // main.py toggles GP2 every 500 ms after the boot: sample the LED current each 100 ms.
    const samples: number[] = [];
    let serial = '';
    for (let i = 0; i < 40; i++) {
      const s = ms.advance(0.1).get(id);
      if (s?.usb) serial += String.fromCharCode(...s.usb);
      samples.push(ms.result!.parts[led].current > 0.001 ? 1 : 0);
    }
    const changes = samples.flatMap((v, i) => (i > 0 && v !== samples[i - 1] ? [i] : []));
    expect(changes.length).toBeGreaterThanOrEqual(6);
    // Each state lasts about 500 ms (5 samples of 100 ms, give or take one).
    for (let i = 1; i < changes.length; i++) expect(Math.abs(changes[i] - changes[i - 1] - 5)).toBeLessThanOrEqual(1);
    expect(serial).toBe(''); // main.py never returns to the REPL, so there is no banner
    expect(ms.result!.parts[id].volts!.gp2).toBeGreaterThanOrEqual(0);
  }, 120_000);

  it('reads the potentiometer on ADC0 and prints it on the USB serial', async () => {
    const { ms, id } = await start('Pico potentiometer');
    let serial = '';
    for (let i = 0; i < 12; i++) {
      const s = ms.advance(0.1).get(id);
      if (s?.usb) serial += String.fromCharCode(...s.usb);
    }
    const m = /ADC0: (\d+) \((\d\.\d\d) V\)/.exec(serial);
    expect(m, serial).not.toBeNull();
    expect(Number(m![2])).toBeGreaterThan(1.4); // half of 3.3 V (the 3V3 rail's own resistance moves it a little)
    expect(Number(m![2])).toBeLessThan(1.9);
  }, 120_000);

  it('shows the REPL on the USB serial and takes typed input', async () => {
    const scene = new Scene();
    const p = scene.add({ typeId: 'pico', col: 0, row: 0, rotation: 0 });
    scene.files[p.boardId!].files = { 'helper.py': 'X = 41\n' };
    const rt = new BoardRuntimes((id) => buildInput(scene, id));
    rt.sync(boardParts(scene));
    await rt.runBoard(p.id);
    expect(rt.boardRunState(p.id).messages.join(' ')).toMatch(/No main\.py/);
    const emu = rt.get(p.id)!.emulator!;
    let text = '';
    const run = (ms: number): void => {
      for (let i = 0; i < ms; i++) text += String.fromCharCode(...(emu.run(125_000).serial.usb ?? []));
    };
    run(300);
    expect(text).toContain('MicroPython v1.29.0');
    expect(text.endsWith('>>> ')).toBe(true);
    expect(rt.sendSerial(p.id, 'usb', [...new TextEncoder().encode('import helper; print(helper.X + 1)\n')])).toBe(true);
    text = '';
    run(300);
    expect(text).toContain('42');
    // Reset builds again from the files and starts from zero.
    await rt.resetBoard(p.id);
    expect(rt.get(p.id)!.emulator!.cycles).toBe(0);
  }, 120_000);

  it('tells the board status when the program uses PIO', async () => {
    const scene = new Scene();
    const p = scene.add({ typeId: 'pico', col: 0, row: 0, rotation: 0 });
    scene.files[p.boardId!].files['main.py'] = 'import rp2\nprint("go")\n@rp2.asm_pio()\ndef f():\n    nop()\nrp2.StateMachine(0, f).active(1)\n';
    const rt = new BoardRuntimes((id) => buildInput(scene, id));
    rt.sync(boardParts(scene));
    await rt.runBoard(p.id);
    const emu = rt.get(p.id)!.emulator!;
    for (let i = 0; i < 100; i++) emu.run(125_000);
    expect(rt.boardRunState(p.id).messages.join(' ')).toMatch(/PIO is not simulated/);
  }, 120_000);
});
