// The Pico as a board of the app (BoardSpec for the parts list). The emulator
// needs the boot ROM and the MicroPython firmware (public/firmware/rp2040/),
// which are fetched once: prepare() loads them on the main thread before a
// board starts, and the simulation Worker is given the same bytes with the
// program (setAssets), so create() itself stays synchronous like the AVR one.
// Time is emulated cycles only: the terminal's first Enter is sent at a fixed
// emulated time, not after a wall-clock delay.

import type { BoardSpec } from '../board';
import { loadPicoAssets } from './assets';
import { OPEN_ROM_NOTE, ROM_REJECTED_NOTE } from './romhost';
import { PICO_ELECTRICAL, PICO_FLASH_BYTES, PICO_IO, PICO_SERIAL_PORTS, PICO_SERIAL_USB, PicoEmulator, type PicoAssets } from './pico';
import type { SliceResult } from '../board';

let assets: PicoAssets | null = null;
let loading: Promise<PicoAssets> | null = null;

/** Use these assets (tests, the Worker). */
export function setPicoAssets(a: PicoAssets): void {
  assets = a;
}

/** Forget the loaded assets so the next start loads them again (after the user imported or removed their own boot ROM). */
export function reloadPicoAssets(): void {
  assets = null;
  loading = null;
}

export function getPicoAssets(): PicoAssets | null {
  return assets;
}

/** Load the boot ROM and firmware once (a failed load is tried again next time). */
export function ensurePicoAssets(): Promise<PicoAssets> {
  if (assets) return Promise.resolve(assets);
  loading ??= loadPicoAssets().then(
    (a) => (assets = a),
    (e) => {
      loading = null;
      throw new Error(`The Pico firmware could not be loaded (${e instanceof Error ? e.message : String(e)}).`);
    },
  );
  return loading;
}

/** Emulated time after which a terminal that opened the USB port has asked for the REPL (its first Enter). */
export const TERMINAL_ENTER_MS = 20;

/** The Pico with the serial console as its USB host: one Enter at a fixed emulated time makes the REPL banner appear. */
export class PicoBoard extends PicoEmulator {
  private enterSent = false;

  run(cycles: number): SliceResult {
    if (!this.enterSent && this.cycles >= (TERMINAL_ENTER_MS * this.clockHz) / 1000) {
      this.enterSent = true;
      this.sendSerial(PICO_SERIAL_USB.id, [13, 10]);
    }
    return super.run(cycles);
  }

  reset(): void {
    super.reset();
    this.enterSent = false;
  }

  /** Short texts for what the program used that the emulator does not run (shown in the board status). */
  notices(): string[] {
    const rom = this.bootromKind === 'open' ? [OPEN_ROM_NOTE] : [];
    if (this.bootromRejected) rom.push(ROM_REJECTED_NOTE);
    rom.push(...this.warnings().map((w) => (w.feature === 'pio' ? 'PIO is not simulated: its programs do not run.' : 'The second core is not simulated: the board stopped.')));
    return rom;
  }
}

export const PICO_SPEC: BoardSpec = {
  flashBytes: PICO_FLASH_BYTES,
  io: PICO_IO,
  electrical: PICO_ELECTRICAL,
  serialPorts: PICO_SERIAL_PORTS,
  async prepare() {
    await ensurePicoAssets();
  },
  getAssets: getPicoAssets,
  setAssets: (a) => setPicoAssets(a as PicoAssets),
  create(flash) {
    if (!assets) throw new Error('The Pico firmware is not loaded yet.');
    return new PicoBoard({ ...assets, fsImage: flash.length > 0 ? flash : undefined });
  },
};
