// The five Pico hand-test projects (test-projects/01..05) run headless on the open boot ROM:
// each board's files are loaded the way the app does and the output is compared with what the
// test-projects README promises. (The app wiring, LEDs and the editor are not part of this.)
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { unzipSync, strFromU8 } from 'fflate';
import { describe, expect, it } from 'vitest';
import type { BoardInputs } from '../board';
import { PICO_IO } from './pico';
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
