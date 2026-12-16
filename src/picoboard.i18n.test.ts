// The strings of the Pico board (build messages, status notices, examples) are in every translated interface.
import { afterEach, describe, expect, it } from 'vitest';
import { MicroPythonCompiler } from './build/micropython';
import { EXAMPLES } from './examples';
import { LANGUAGES, setLanguage, t } from './i18n';
import { PicoBoard } from './mcu/rp2040/spec';
import { OPEN_ROM_NOTE, romErrorText, ROM_REJECTED_NOTE } from './mcu/rp2040/romhost';

const STRINGS = [
  ...EXAMPLES.filter((e) => e.name.startsWith('Pico')).flatMap((e) => [e.name, e.hint]),
  'This board always runs at this clock.', 'Files packaged for the board',
  'No Python files: add a main.py to the board folder. The Pico runs it when it starts.',
  'Files in folders are not copied to the Pico (it holds the board folder only): {files}',
  'No main.py: the board starts at the REPL. Type import name in the serial console to run a file.',
  'The files do not fit on the Pico: {why}',
  'Python is not checked here: errors appear on the USB serial console when the program runs.',
  'Packaged {count} files for the Pico ({size} of {max} flash file system).',
  'PIO is not simulated: its programs do not run.', 'The second core is not simulated: the board stopped.',
  OPEN_ROM_NOTE, ROM_REJECTED_NOTE,
  'Import the boot ROM file (.elf or .bin, any name) of your own RP2040. The app checks the file and keeps it. Applies at the next Run from stopped.',
  'Import your own boot ROM…', 'Use the open-source boot ROM', 'Using your own boot ROM ({kind}).',
  ...(['size', 'unknown', 'read', 'write', 'damaged'] as const).map((code) => romErrorText(code === 'size' ? { code, size: 1 } : code === 'unknown' ? { code, hash: 'x' } : { code }).key),
];

describe('Pico strings are translated', () => {
  afterEach(() => setLanguage('en'));
  it('has the notices the emulator wrapper can say', () => {
    expect(PicoBoard.prototype.notices).toBeTypeOf('function');
  });
  for (const { id } of LANGUAGES.filter(({ id }) => id !== 'en')) {
    it(`in ${id}`, async () => {
      setLanguage(id);
      for (const s of STRINGS) expect(t(s), s).not.toBe(s);
      // Placeholders survive in the build output.
      const r = await new MicroPythonCompiler().build({ boardTypeId: 'pico', files: { 'main.py': 'x = 1\n', 'lib/a.py': '' } });
      expect(r.ok && r.summary).not.toMatch(/\{/);
      expect(r.ok && r.messages.join(' ')).toContain('lib/a.py');
    });
  }
});
