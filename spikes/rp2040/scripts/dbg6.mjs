import { createBoard } from './lib.mjs';
const b = createBoard(); b.run(5e9, () => b.connected); b.send('\r\n'); b.run(150e6, () => b.text().includes('>>>'));
b.send('from machine import UART, Pin\r'); b.run(20e6);
b.send('u = UART(0, baudrate=115200, tx=Pin(0), rx=Pin(1))\r'); b.run(20e6);
const seen = new Map(); const orig = b.mcu.readUint32.bind(b.mcu);
b.mcu.readUint32 = (a) => { const v = orig(a); if (a >= 0x40000000) { const k = a.toString(16) + '=' + (v >>> 0).toString(16); seen.set(k, (seen.get(k) || 0) + 1); } return v; };
b.run(2e6);
console.log([...seen].sort((x, y) => y[1] - x[1]).slice(0, 8));
