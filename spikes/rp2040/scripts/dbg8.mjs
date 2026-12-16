import { createBoard } from './lib.mjs';
const b = createBoard(); b.run(5e9, () => b.connected); b.send('\r\n'); b.run(150e6, () => b.text().includes('>>>'));
const tx = []; const u0 = b.mcu.uart[0]; u0.onByte = (v) => tx.push(v);
// experiment: only raise the TX interrupt when the firmware has not just serviced it (host-side patch, not a fix)
let txPending = false;
u0.checkInterrupts = function () { this.rp2040.setInterrupt(this.irq, !!(this.interruptStatus & this.interruptMask & ~0x20)); };
const step = (s, ms = 100) => { b.clear(); b.send(s + '\r'); const ok = b.run(ms * 1e6, () => /\r\n>>> $/.test(b.text())); console.log(ok ? 'OK ' : 'HANG', JSON.stringify(s), '->', JSON.stringify(b.text().replace(s + '\r\n', '').slice(0, 200))); };
step('from machine import UART, Pin');
step('u = UART(0, baudrate=115200, tx=Pin(0), rx=Pin(1))');
step("print(u.write(b'hello'))");
u0.feedByte(104); u0.feedByte(105); b.run(2e6);
step('print(u.any(), u.read())');
console.log('host saw tx', Buffer.from(tx).toString());
