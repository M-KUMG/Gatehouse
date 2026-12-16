import { createBoard } from './lib.mjs';
const b = createBoard(); b.run(5e9, () => b.connected); b.send('\r\n'); b.run(150e6, () => b.text().includes('>>>'));
const step = (s, ms = 100) => { b.clear(); b.send(s + '\r'); b.run(ms * 1e6, () => /\r\n>>> $/.test(b.text())); console.log(JSON.stringify(s), '->', JSON.stringify(b.text().slice(0, 250)), 'pc', b.mcu.core.PC.toString(16), 'waiting', b.mcu.core.waiting); };
step('from machine import UART, Pin');
step('u = UART(0, baudrate=115200, tx=Pin(0), rx=Pin(1))', 100);
step('', 50);
