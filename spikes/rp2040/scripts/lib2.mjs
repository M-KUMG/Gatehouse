import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createBoard, root } from './lib.mjs';
// Build a board with main.py = src (via littlefs image built by python tool) and optional pin listeners.
let n = 0;
export function boardWithMain(src, { pins = [], noUsb } = {}) {
  const f = `${root}/work/m${n++}.py`;
  fs.writeFileSync(f, src);
  execFileSync(`${root}/pyenv/Scripts/python.exe`, [`${root}/scripts/mkfs.py`, f, f + '.img'], { stdio: 'ignore' });
  const b = createBoard({ fsImage: fs.readFileSync(f + ".img"), noUsb });
  b.events = [];
  for (const p of pins) b.mcu.gpio[p].addListener((s, o) => b.events.push([p, s, o, b.clock.nanos]));
  return b;
}
export async function repl(b, s, ms = 2000e6) {
  b.clear(); b.send(s + '\r'); const e0 = b.clock.nanos;
  b.run(ms, () => /\r\n>>> $/.test(b.text()));
  return b.text().replace(s + '\r\n', '').replace(/\r\n>>> $/, '');
}
export function boot(b) { b.run(5e9, () => b.connected); b.send('\r\n'); b.run(150e6, () => b.text().includes('>>>')); }
