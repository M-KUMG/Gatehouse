// Shared harness: boots MicroPython on rp2040js headless, deterministic (no wall-clock in sim).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Simulator, USBCDC, ConsoleLogger, LogLevel } from 'rp2040js';

const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '..');
export const UF2 = path.join(root, 'vendor', process.env.UF2 || 'RPI_PICO-v1.29.0.uf2');

// Bootrom is DATA in the upstream demo file; parse the hex numbers as text, never import/execute it.
export function loadBootromWords() {
  const txt = fs.readFileSync(path.join(root, 'vendor/rp2040js-src/demo/bootrom.ts'), 'utf8');
  const body = txt.slice(txt.indexOf('new Uint32Array(['));
  const words = [...body.matchAll(/0x[0-9a-fA-F]{1,8}/g)].map((m) => Number(m[0]) >>> 0);
  return new Uint32Array(words);
}

export function loadUF2(file, mcu) {
  const b = fs.readFileSync(file);
  let blocks = 0;
  for (let o = 0; o + 512 <= b.length; o += 512) {
    if (b.readUInt32LE(o) !== 0x0a324655) throw new Error('bad uf2 magic');
    const addr = b.readUInt32LE(o + 12), size = b.readUInt32LE(o + 16);
    mcu.flash.set(b.subarray(o + 32, o + 32 + size), addr - 0x10000000);
    blocks++;
  }
  return blocks;
}

export function createBoard({ fsImage, noUsb } = {}) {
  const sim = new Simulator(); const clock = sim.clock;
  const mcu = sim.rp2040;
  mcu.loadBootrom(loadBootromWords());
  const logs = { debug: 0, info: 0, warn: 0, error: 0, first: [] };
  const lg = (k) => (_c, m) => { logs[k]++; if (logs.first.length < 5 && k !== 'debug') logs.first.push(k + ': ' + m); };
  mcu.logger = { debug: lg('debug'), info: lg('info'), warn: lg('warn'), error: lg('error') };
  loadUF2(UF2, mcu);
  if (fsImage) mcu.flash.set(fsImage, 0xa0000);
  const cdc = noUsb ? { sendSerialByte(){} } : new USBCDC(mcu.usbCtrl);
  let out = [];
  cdc.onSerialData = (v) => { for (const x of v) out.push(x); };
  const board = { logs, mcu, clock, cdc, connected: false, cycles: 0 };
  cdc.onDeviceConnected = () => { board.connected = true; };
  mcu.core.PC = 0x10000000;
  const cycleNanos = 1e9 / 125e6;
  board.instr = 0;
  // run for at most `ns` of emulated time (or until predicate true)
  board.run = (ns, until) => {
    const end = clock.nanos + ns;
    let n = 0;
    while (clock.nanos < end) {
      if (mcu.core.waiting) {
        const d = Math.min(clock.nanosToNextAlarm, end - clock.nanos);
        clock.tick(Math.max(d, 1));
      } else {
        const c = mcu.core.executeInstruction();
        clock.tick(c * cycleNanos);
        board.instr++;
      }
      if (until && (++n & 1023) === 0 && until()) return true;
    }
    return until ? until() : false;
  };
  board.text = () => Buffer.from(out).toString('latin1');
  board.clear = () => { out = []; };
  board.send = (s) => { for (const ch of Buffer.from(s, 'latin1')) cdc.sendSerialByte(ch); };
  board.cycleCount = () => Math.round(clock.nanos / cycleNanos);
  return board;
}
