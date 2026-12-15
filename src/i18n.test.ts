import { afterEach, describe, expect, it } from 'vitest';
import { EXAMPLES } from './examples';
import { GATE_PARTS } from './gateparts';
import { LANGUAGES, setLanguage, t } from './i18n';

describe('translated example and gate catalogs', () => {
  afterEach(() => setLanguage('en'));

  for (const { id } of LANGUAGES.filter(({ id }) => id !== 'en')) {
    it(`covers every example description and logic gate name in ${id}`, () => {
      setLanguage(id);
      for (const { hint } of EXAMPLES) expect(t(hint)).not.toBe(hint);
      for (const { name } of GATE_PARTS) expect(t(name)).not.toBe(name);
    });

    it(`localizes recovery and replacement prompts and preserves project names in ${id}`, () => {
      setLanguage(id);
      for (const label of ['Restore last session?', 'Start empty', 'Restore', 'Discard changes']) {
        expect(t(label)).not.toBe(label);
      }
      const name = 'My {count} <circuit>';
      for (const message of [
        '"{name}" has changes that are not saved. Discard them?',
        '"{name}" was open with unsaved changes when {app} was last closed. Parts: {count}. This copy is kept in the browser only.',
        '"{name}" was open when {app} was last closed. Parts: {count}. This copy is kept in the browser only.',
      ]) {
        const rendered = t(message, { name, app: 'Gatehouse', count: 17 });
        expect(rendered).toContain(name);
        expect(rendered).not.toMatch(/was open|Discard them/);
        if (message.includes('{app}')) {
          expect(rendered).toContain('Gatehouse');
          expect(rendered).toContain('17');
        }
      }
    });
  }
});
