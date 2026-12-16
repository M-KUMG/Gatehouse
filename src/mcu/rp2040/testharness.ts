// Test helpers (node only): the vendored assets and a console that drives a
// PicoEmulator in emulated-time slices.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { PinEvent } from '../board';
import { PICO_CLOCK_HZ, PicoEmulator, type PicoAssets, type PicoOptions } from './pico';

const dir = fileURLToPath(new URL('../../../public/firmware/rp2040/', import.meta.url));

export const FIRMWARE_FILE = 'RPI_PICO-v1.29.0.uf2';
export const BOOTROM_FILE = 'bootrom-open.bin';

export function loadAssets(): PicoAssets {
  return {
    bootrom: new Uint8Array(readFileSync(dir + BOOTROM_FILE)),
    bootromKind: 'open',
    firmware: new Uint8Array(readFileSync(dir + FIRMWARE_FILE)),
  };
}

export const msToCycles = (ms: number): number => Math.round((ms * PICO_CLOCK_HZ) / 1000);

export class TestConsole {
  readonly pico: PicoEmulator;
  readonly events: PinEvent[] = [];
  readonly serial: Record<string, number[]> = {};
  text = '';

  constructor(options: Partial<PicoOptions> = {}) {
    this.pico = new PicoEmulator({ ...loadAssets(), ...options });
  }

  /** Run `ms` of emulated time (1 ms slices), stopping early when `until()` is true. Returns whether it was. */
  run(ms: number, until?: () => boolean): boolean {
    for (let t = 0; t < ms; t++) {
      const slice = this.pico.run(msToCycles(1));
      this.events.push(...slice.events);
      for (const [port, bytes] of Object.entries(slice.serial)) {
        (this.serial[port] ??= []).push(...bytes);
        if (port === 'usb') this.text += Buffer.from(bytes).toString('latin1');
      }
      if (until?.()) return true;
    }
    return until ? until() : false;
  }

  send(s: string, port = 'usb'): void {
    this.pico.sendSerial(port, [...Buffer.from(s, 'latin1')]);
  }

  /** Boot to the REPL prompt (the USB host side asks for it with an Enter once the port is open, as a terminal would). */
  boot(maxMs = 500): void {
    this.run(40);
    this.send('\r\n');
    if (!this.run(maxMs, () => this.text.includes('>>> '))) throw new Error(`No REPL prompt after ${maxMs} ms: ${JSON.stringify(this.text.slice(-200))}`);
  }

  /** Type a line at the REPL and return the output up to the next prompt. */
  repl(line: string, maxMs = 2000): string {
    this.text = '';
    this.send(line + '\r');
    if (!this.run(maxMs, () => /\r\n>>> $/.test(this.text))) throw new Error(`No prompt after "${line}": ${JSON.stringify(this.text.slice(-300))}`);
    return this.text.replace(line + '\r\n', '').replace(/\r\n>>> $/, '');
  }
}
