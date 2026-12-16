// The boot ROM part of the Pico's property popup (the clock chooser, see clockedit.ts): a note that the
// board runs an open-source replacement ROM, and, in the desktop app only, a way to import the user's own
// RP2040 boot ROM (.elf or .bin) instead. The app checks the file and keeps it
// (electron/bootromstore.cjs); the board takes it at its next Run from stopped.

import { t, uiText } from './i18n';
import { reloadPicoAssets } from './mcu/rp2040/spec';
import { OPEN_ROM_NOTE, romErrorText, romHost, type RomErrorInfo } from './mcu/rp2040/romhost';

const HINT =
  'Import the boot ROM file (.elf or .bin, any name) of your own RP2040. The app checks the file and keeps it. Applies at the next Run from stopped.';

function line(className: string): HTMLDivElement {
  const el = document.createElement('div');
  el.className = className;
  return el;
}

function button(label: string): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'rom-button';
  uiText(b, label);
  return b;
}

/**
 * `onBusy(true)` while the app's file dialog is open (the popup must not close when the window loses the focus).
 * `onChanged` runs after the user imported or removed a ROM.
 */
export function bootromSection(onBusy: (busy: boolean) => void, onChanged: () => void): HTMLElement {
  const box = line('rom-section');
  const note = line('clock-note');
  uiText(note, OPEN_ROM_NOTE);
  box.append(note);
  const host = romHost();
  if (!host) return box;

  const status = line('clock-note rom-status');
  const buttons = line('rom-buttons');
  const importButton = button('Import your own boot ROM…');
  const removeButton = button('Use the open-source boot ROM');
  buttons.append(importButton, removeButton);
  box.append(status, buttons);

  const say = (e: RomErrorInfo): void => {
    const { key, values } = romErrorText(e);
    status.textContent = t(key, values);
    status.classList.add('rom-error');
  };
  const refresh = async (): Promise<void> => {
    const s = await host.bootromStatus();
    status.classList.remove('rom-error');
    note.hidden = s.imported !== null;
    removeButton.hidden = s.imported === null;
    if (s.imported) status.textContent = t('Using your own boot ROM ({kind}).', { kind: s.imported.toUpperCase() });
    else if (s.error) say(s.error);
    else status.textContent = t(HINT);
  };
  void refresh();

  importButton.addEventListener('click', async () => {
    onBusy(true);
    try {
      const r = await host.importBootrom();
      if ('error' in r) {
        say(r.error);
        return;
      }
      if ('imported' in r) {
        reloadPicoAssets();
        onChanged();
      }
      await refresh();
    } finally {
      onBusy(false);
    }
  });
  removeButton.addEventListener('click', async () => {
    const r = await host.removeBootrom();
    if ('error' in r) {
      say(r.error);
      return;
    }
    reloadPicoAssets();
    onChanged();
    await refresh();
  });
  return box;
}
