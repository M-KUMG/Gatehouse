// The five Pico hand-test projects (test-projects/01..05) run headless on the open boot ROM:
// each board's files are loaded the way the app does and the output is compared with what the
// test-projects README promises. (The app wiring, LEDs and the editor are not part of this.)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { BoardInputs } from '../board';
import { projectFromBytes } from '../../project/diskfile';
import { Project } from '../../project/project';
import { buildNetlist } from '../../simulation';
import { MixedSignal, SLICE_SECONDS } from '../mixedsignal';
import { PICO_ELECTRICAL, PICO_IO, PicoEmulator } from './pico';
import { loadAssets } from './testharness';
import { TestConsole } from './testharness';

const dir = fileURLToPath(new URL('../../../test-projects/', import.meta.url));
const inputs = (digital: Record<number, boolean> = {}, analog: Record<number, number> = {}): BoardInputs => ({
  digital: PICO_IO.map((_, i) => digital[i] === true),
  analog: PICO_IO.map((_, i) => analog[i] ?? 0),
});

/** The files of the project's first board folder (boards/pico-1/...). */
function boardFiles(name: string): Record<string, string> {
  const zip = unzipSync(new Uint8Array(readFileSync(dir + name)));
  const files: Record<string, string> = {};
  for (const [path, bytes] of Object.entries(zip)) {
    const m = /\/boards\/pico-1\/(.+)$/.exec(path);
    if (m) files[m[1]] = strFromU8(bytes);
  }
  return files;
}

describe('Pico test projects on the open boot ROM', () => {
  it('01-pico-repl: banner and 6*7', () => {
    const t = new TestConsole({ files: boardFiles('01-pico-repl.gth') });
    t.boot();
    expect(t.text).toContain('MicroPython v1.29.0');
    expect(t.repl('print(6*7)')).toBe('42');
    t.repl('from machine import Pin; Pin(2, Pin.OUT).value(1)');
    expect(t.pico.drives()[2]).toBe('H');
  });

  it('02-pico-button-led: the button lights the LED and prints', () => {
    const t = new TestConsole({ files: boardFiles('02-pico-button-led.gth') });
    t.pico.setInputs(inputs({ 14: true }));
    t.run(300);
    expect(t.pico.drives()[2]).toBe('L');
    t.pico.setInputs(inputs({ 14: false }));
    t.run(100);
    expect(t.pico.drives()[2]).toBe('H');
    expect(t.text).toContain('button pressed');
    t.pico.setInputs(inputs({ 14: true }));
    t.run(100);
    expect(t.text).toContain('button released');
  });

  it('03-pico-pio-notice: one PIO notice, the LED keeps toggling', () => {
    const t = new TestConsole({ files: boardFiles('03-pico-pio-notice.gth') });
    t.run(1800);
    expect(t.pico.warnings().filter((w) => w.feature === 'pio')).toHaveLength(1);
    expect(t.pico.stopped).toBe(false);
    const levels = new Set(t.events.map((e) => e.drives[2]));
    expect(levels.has('H') && levels.has('L')).toBe(true);
  });

  it('04-pico-thread-stop: the board stops with one message', () => {
    const t = new TestConsole({ files: boardFiles('04-pico-thread-stop.gth') });
    t.run(400);
    expect(t.pico.stopped).toBe(true);
    expect(t.pico.warnings().filter((w) => w.feature === 'second-core')).toHaveLength(1);
    expect(t.text).toContain('The second core (_thread) is not supported');
    expect(t.text).not.toContain('this line should not print');
  });

  it('05-pico-adc-pwm: prints the ADC reading and duty with float formatting', () => {
    const t = new TestConsole({ files: boardFiles('05-pico-adc-pwm.gth') });
    t.pico.setInputs(inputs({}, { 26: 1.65 }));
    t.run(800);
    const m = /ADC0: (\d+) duty: (\d+)%/.exec(t.text);
    expect(m, t.text).not.toBeNull();
    expect(Math.abs(Number(m![1]) - 32768)).toBeLessThan(200);
    expect(m![2]).toBe('50');
    t.text = '';
    t.pico.setInputs(inputs({}, { 26: 3.3 * 0.25 }));
    t.run(600);
    const m2 = /ADC0: (\d+) duty: (\d+)%/.exec(t.text);
    expect(m2, t.text).not.toBeNull();
    expect(m2![2]).toBe('25');
  });
});

describe('Pico test project 02 in the circuit', () => {
  it('the unpressed button reads high from the start: no LED pulse, no "button released" line', () => {
    const name = '02-pico-button-led.gth';
    const project = new Project();
    project.load(projectFromBytes(name, new Uint8Array(readFileSync(dir + name))).file);
    const board = project.scene.parts.find((p) => p.typeId === 'pico');
    expect(board).toBeDefined();
    const mixed = new MixedSignal();
    const pico = new PicoEmulator({ ...loadAssets(), files: boardFiles(name) });
    mixed.setCircuit(buildNetlist(project.scene).input, [{ partId: board!.id, io: PICO_IO, electrical: PICO_ELECTRICAL, emulator: pico, running: true }]);
    const gp2: string[] = [];
    mixed.observer = { boards: () => {}, slice: (_s, r) => gp2.push(...r.events.map((e) => e.drives[2])) };
    let text = '';
    for (let i = 0; i < 150; i++) {
      for (const bytes of mixed.advance(SLICE_SECONDS).values()) text += Buffer.from(bytes.usb ?? []).toString('latin1');
    }
    expect(gp2).not.toContain('H');
    expect(text).not.toContain('button');
  });
});

describe('Pico pin that goes from output to input in the circuit', () => {
  it('reads the pull-up level at once, not its own old output level', () => {
    const main = [
      'from machine import Pin',
      'import time',
      'p = Pin(14, Pin.OUT, value=0)',
      'time.sleep_ms(5)',
      'p = Pin(14, Pin.IN, Pin.PULL_UP)',
      "print('v=%d' % p.value())",
    ].join('\n') + '\n';
    const mixed = new MixedSignal();
    const pico = new PicoEmulator({ ...loadAssets(), files: { 'main.py': main } });
    const input = { components: [{ id: 1, model: { kind: 'board' as const, rails: { ...PICO_ELECTRICAL.rails }, io: {} } }, { id: 2, model: { kind: 'resistor' as const, ohms: 1e6 } }], links: [[{ part: 2, pin: 'a' }, { part: 1, pin: 'gp14' }], [{ part: 2, pin: 'b' }, { part: 1, pin: 'gnd' }]] as [{ part: number; pin: string }, { part: number; pin: string }][] };
    mixed.setCircuit(input, [{ partId: 1, io: PICO_IO, electrical: PICO_ELECTRICAL, emulator: pico, running: true }]);
    let text = '';
    for (let i = 0; i < 80; i++) for (const bytes of mixed.advance(SLICE_SECONDS).values()) text += Buffer.from(bytes.usb ?? []).toString('latin1');
    expect(text).toContain('v=1');
  });
});
