// The user's own RP2040 boot ROM, as the Electron app offers it (electron/bootromstore.cjs,
// exposed by electron/preload.cjs on window.gatehouseHost). The web app has none of it: it
// always runs the open-source boot ROM that ships with Gatehouse. Everything the page shows
// about the ROM comes from here, so the texts are in one place.

/** Shown on the Pico while the open-source boot ROM is in use. */
export const OPEN_ROM_NOTE = 'Boot ROM: this board uses an open-source replacement that is not cycle- or float-accurate to real silicon.';
/** Shown when the imported ROM could not be used and the open one runs instead. */
export const ROM_REJECTED_NOTE = 'Your own boot ROM could not be used. The open-source boot ROM is used instead.';

export type RomVariant = 'b1' | 'b2';

/** Error codes of electron/bootromstore.cjs, with the values their texts need. */
export type RomErrorInfo =
  | { code: 'size'; size: number }
  | { code: 'unknown'; hash: string }
  | { code: 'read' | 'write' | 'damaged' | 'refused' };

export interface RomHost {
  bootromStatus(): Promise<{ imported: RomVariant | null; error?: RomErrorInfo }>;
  loadBootrom(): Promise<{ bytes: Uint8Array; kind: RomVariant } | { bytes: null } | { error: RomErrorInfo }>;
  importBootrom(): Promise<{ imported: RomVariant } | { cancelled: true } | { error: RomErrorInfo }>;
  removeBootrom(): Promise<{ imported: null } | { error: RomErrorInfo }>;
}

/** The host when this page runs in the Electron app, else null. */
export function romHost(): RomHost | null {
  const host = (globalThis as { gatehouseHost?: Partial<RomHost> }).gatehouseHost;
  const has = (k: keyof RomHost): boolean => typeof host?.[k] === 'function';
  return host && has('bootromStatus') && has('loadBootrom') && has('importBootrom') && has('removeBootrom') ? (host as RomHost) : null;
}

/** The text for an error of the store, as a key for t() and its values. */
export function romErrorText(e: RomErrorInfo): { key: string; values?: Record<string, string | number> } {
  switch (e.code) {
    case 'size':
      return { key: 'The file is {size} bytes; a boot ROM has exactly 16384 bytes.', values: { size: e.size } };
    case 'unknown':
      return { key: 'This is not a known RP2040 boot ROM (SHA-256 {hash}).', values: { hash: e.hash } };
    case 'write':
      return { key: 'The boot ROM could not be saved in the app data folder.' };
    case 'damaged':
      return { key: 'The saved boot ROM no longer matches its checksum.' };
    default:
      return { key: 'The file could not be read.' };
  }
}
