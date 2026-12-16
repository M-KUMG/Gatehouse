import { createBoard } from './lib.mjs';
for (const code of ['UART(1, 9600)', 'UART(0, 115200)', 'UART(1, 9600, tx=Pin(4), rx=Pin(5))']) {
  const b = createBoard(); b.run(5e9, () => b.connected); b.send('\r\n'); b.run(150e6, () => b.text().includes('>>>'));
  b.send('from machine import UART, Pin\r'); b.run(20e6); b.clear();
  b.send('u = ' + code + '\r\n'); const ok = b.run(300e6, () => /\r\n>>> $/.test(b.text()));
  let w = ''; if (ok) { b.clear(); b.send("print(u.write(b'hi'), u.any())\r"); b.run(100e6); w = JSON.stringify(b.text()); }
  console.log(code, 'constructor returned:', ok, w);
}
