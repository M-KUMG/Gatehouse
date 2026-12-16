// The Pico's "build": nothing is compiled. MicroPython runs the .py files as
// text, so a build packages the board's files into the flash file system the
// firmware boots from (a LittleFS image, see src/mcu/rp2040/littlefs.ts) and
// checks what it honestly can: that there are Python files, that main.py is
// there, that every file fits. Python itself is not parsed here: syntax errors
// and exceptions appear on the board's USB serial console when the program runs.

import { t } from '../i18n';
import { buildLittleFs, LFS_BLOCK_COUNT, LFS_BLOCK_SIZE } from '../mcu/rp2040/littlefs';
import type { BuildInput, BuildResult, Compiler } from './compiler';

/** Board types that run MicroPython from files (no toolchain, no compile step). */
export function isMicroPythonBoard(typeId: string): boolean {
  return typeId === 'pico';
}

export const MAIN_PY = 'main.py';

const lower = (s: string): string => s.toLowerCase();
const NOT_CHECKED = 'Python is not checked here: errors appear on the USB serial console when the program runs.';
/** Files that stay on the computer: notes and compiled AVR firmware are not Pico files. */
const NOT_COPIED = /\.(md|hex)$/i;

const kb = (bytes: number): string => (bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`);

export class MicroPythonCompiler implements Compiler {
  readonly id = 'micropython';
  readonly direct = true;

  available(): boolean {
    return true;
  }

  build(input: BuildInput): Promise<BuildResult> {
    return Promise.resolve(this.run(input));
  }

  private run(input: BuildInput): BuildResult {
    const paths = Object.keys(input.files).sort();
    const python = paths.filter((p) => lower(p).endsWith('.py'));
    if (python.length === 0) {
      return { ok: false, errors: [t('No Python files: add a main.py to the board folder. The Pico runs it when it starts.')] };
    }
    const messages: string[] = [];
    const flat: Record<string, string> = {};
    const nested: string[] = [];
    for (const path of paths) {
      if (NOT_COPIED.test(path)) continue;
      if (path.includes('/')) nested.push(path);
      else flat[path] = input.files[path];
    }
    if (nested.length > 0) {
      const shown = nested.slice(0, 3).join(', ') + (nested.length > 3 ? ', ...' : '');
      messages.push(t('Files in folders are not copied to the Pico (it holds the board folder only): {files}', { files: shown }));
    }
    const hasMain = Object.hasOwn(flat, MAIN_PY);
    if (!hasMain) {
      messages.push(t('No main.py: the board starts at the REPL. Type import name in the serial console to run a file.'));
    }
    let image: Uint8Array;
    try {
      image = buildLittleFs(flat);
    } catch (e) {
      const why = e instanceof Error ? e.message : String(e);
      return { ok: false, errors: [t('The files do not fit on the Pico: {why}', { why })] };
    }
    const names = Object.keys(flat);
    const total = names.reduce((n, p) => n + new TextEncoder().encode(flat[p]).length, 0);
    const summary = t('Packaged {count} files for the Pico ({size} of {max} flash file system).', {
      count: names.length, size: kb(total), max: kb(LFS_BLOCK_COUNT * LFS_BLOCK_SIZE),
    });
    // The chip shows the warnings only; the build output also gets the note that Python is not parsed here.
    const buildMessages = [...messages, t(NOT_CHECKED)].map((message) => ({ severity: 'note' as const, message, raw: message }));
    return { ok: true, hex: '', image, source: 'micropython', name: hasMain ? MAIN_PY : python[0], messages, summary, buildMessages };
  }
}
