'use strict';
// The page's way to the user's own boot ROM (electron/bootromstore.cjs), as IPC handlers.
// The page never names a path: the file comes from a native dialog opened here, and only the
// verified bytes of the stored copy go back. Requests from anything but the app's own pages are
// refused. Failures come back as { error: { code, ...params } } (never a thrown error).

const S = require('./bootromstore.cjs');

const CHANNEL = {
  status: 'gatehouse:bootrom:status',
  load: 'gatehouse:bootrom:load',
  import: 'gatehouse:bootrom:import',
  remove: 'gatehouse:bootrom:remove',
};

const failure = (e) => ({ error: e instanceof S.RomError ? { code: e.code, ...e.params } : { code: 'read' } });

/** What the page shows: which kind is stored (b1 / b2, or none), and why a stored file is not usable. */
function describeStored(userData, known) {
  try {
    const stored = S.loadStored(userData, known);
    return stored ? { imported: stored.variant, sha256: stored.sha256 } : { imported: null };
  } catch (e) {
    return { imported: null, ...failure(e) };
  }
}

/**
 * @param ipcMain   Electron's ipcMain
 * @param dialog    Electron's dialog
 * @param isAppUrl  true for the app's own origin
 * @param windowOf  (event) -> the BrowserWindow the request came from
 * @param userDataDir  () -> the app's persistent per-user data folder
 * @param known    the accepted images ({ variant, sha256 }); tests give their own
 */
function registerBootromIpc(ipcMain, dialog, isAppUrl, windowOf, userDataDir, known = S.KNOWN) {
  const fromApp = (event) => Boolean(event.senderFrame && isAppUrl(event.senderFrame.url));

  ipcMain.handle(CHANNEL.status, (event) => {
    if (!fromApp(event)) return { error: { code: 'refused' } };
    return describeStored(userDataDir(), known);
  });

  // The stored ROM's bytes, checked again just now. { bytes, kind } | { bytes: null } (none stored) | { error }
  ipcMain.handle(CHANNEL.load, (event) => {
    if (!fromApp(event)) return { error: { code: 'refused' } };
    try {
      const stored = S.loadStored(userDataDir(), known);
      return stored ? { bytes: stored.bytes, kind: stored.variant } : { bytes: null };
    } catch (e) {
      return failure(e);
    }
  });

  ipcMain.handle(CHANNEL.import, async (event) => {
    if (!fromApp(event)) return { error: { code: 'refused' } };
    const result = await dialog.showOpenDialog(windowOf(event), {
      title: 'Import your RP2040 boot ROM (.elf or .bin)',
      buttonLabel: 'Import',
      properties: ['openFile'],
      filters: [{ name: 'Boot ROM image', extensions: ['elf', 'bin'] }, { name: 'All files', extensions: ['*'] }],
    });
    if (result.canceled || result.filePaths.length === 0) return { cancelled: true };
    try {
      const { variant, sha256 } = S.importFile(userDataDir(), result.filePaths[0], known);
      return { imported: variant, sha256 };
    } catch (e) {
      return failure(e);
    }
  });

  ipcMain.handle(CHANNEL.remove, (event) => {
    if (!fromApp(event)) return { error: { code: 'refused' } };
    try {
      S.removeStored(userDataDir());
      return { imported: null };
    } catch (e) {
      return failure(e);
    }
  });
}

module.exports = { CHANNEL, registerBootromIpc, describeStored };
