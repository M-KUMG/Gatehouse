// Loads the vendored Pico assets in the browser / Electron renderer. They are
// plain files in public/firmware/rp2040/ (copied to dist/ by `vite build`,
// served from the app's own origin, so no network is needed once the app is
// installed or cached). Relative URLs resolve against the page, like the
// toolchain packs.

import type { PicoAssets } from './pico';
import { romHost } from './romhost';

export const PICO_ASSET_BASE = './firmware/rp2040/';
/** The open-source boot ROM that ships with the app (source: firmware-src/rp2040-bootrom). */
export const PICO_BOOTROM_FILE = 'bootrom-open.bin';
export const PICO_FIRMWARE_FILE = 'RPI_PICO-v1.29.0.uf2';

async function fetchBytes(url: string): Promise<Uint8Array> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status} ${res.statusText}`);
  return new Uint8Array(await res.arrayBuffer());
}

/**
 * Fetch the boot ROM and the MicroPython firmware (about 700 KB together). In the Electron app a boot ROM the
 * user imported replaces the open-source one (after the app checked it again); if that one cannot be used
 * the open-source ROM runs and `bootromRejected` says so.
 */
export async function loadPicoAssets(base = PICO_ASSET_BASE): Promise<PicoAssets> {
  const [bootrom, firmware] = await Promise.all([fetchBytes(base + PICO_BOOTROM_FILE), fetchBytes(base + PICO_FIRMWARE_FILE)]);
  const host = romHost();
  if (host) {
    try {
      const own = await host.loadBootrom();
      if ('bytes' in own && own.bytes !== null) {
        if (own.bytes.length !== 16384) throw new Error('size');
        return { bootrom: own.bytes, bootromKind: own.kind, firmware };
      }
      if ('error' in own) return { bootrom, bootromKind: 'open', bootromRejected: true, firmware };
    } catch {
      return { bootrom, bootromKind: 'open', bootromRejected: true, firmware };
    }
  }
  return { bootrom, bootromKind: 'open', firmware };
}
