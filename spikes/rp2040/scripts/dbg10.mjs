const lastLine = (c) => c.split('\n').filter(Boolean).pop();
import { createBoard } from './lib.mjs';
const b = createBoard(); b.run(5e9, () => b.connected); b.send('\r\n'); b.run(150e6, () => b.text().includes('>>>'));
const ev = []; b.mcu.gpio[17].addListener((s) => ev.push([s, b.clock.nanos]));
const code = `import rp2, time
from machine import Pin
@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    set(pins, 1) [31]
    nop() [31]
    set(pins, 0) [31]
    nop() [31]
sm = rp2.StateMachine(0, blink, freq=10000, set_base=Pin(17))
t0 = time.ticks_us()
sm.active(1)
time.sleep_ms(60)
sm.active(0)
print('done')`;
b.clear(); b.send('\x05'); b.run(2e6); b.send(code.replace(/\n/g, '\r') + '\r'); b.run(100e6, () => b.text().includes(lastLine(code) + '\r\n=== ')); b.run(0.5e6); b.send('\x04');
b.run(300e6, () => b.text().includes('\r\ndone\r\n'));
const t = ev.filter(e=>e[0]<2);
console.log(JSON.stringify(b.text().slice(-100)));
console.log('events', ev.length, 'level changes', t.length);
console.log(t.slice(0, 12).map(e => e[0] + '@' + (e[1] / 1e3).toFixed(1) + 'us').join(' '));
console.log('sm freq clock', b.mcu.pio[0].machines?.length, b.mcu.clkSys);
const ts = [...new Set(t.map(e => (e[1]/1e3).toFixed(0)))];
console.log('distinct timestamps (us):', ts.length, ts.slice(0, 10).join(','), '...', ts.slice(-3).join(','));
console.log('first-state sequence:', t.slice(0,20).map(e=>e[0]).join(''));
