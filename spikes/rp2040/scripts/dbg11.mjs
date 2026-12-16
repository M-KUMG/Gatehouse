import { createBoard } from './lib.mjs';
const lastLine = (c) => c.split('\n').filter(Boolean).pop();
for (const [freq, prog] of [[1000000, 'set(pins, 1)\n    set(pins, 0)'], [1000000, 'set(pins, 1) [3]\n    set(pins, 0) [3]'], [1000000, 'set(pins, 1)\n    nop() [7]\n    set(pins, 0)\n    nop() [7]']]) {
  const b = createBoard(); b.run(5e9, () => b.connected); b.send('\r\n'); b.run(150e6, () => b.text().includes('>>>'));
  const ev = []; b.mcu.gpio[17].addListener((s) => ev.push([s, b.clock.nanos]));
  const code = `import rp2, time
from machine import Pin
@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    ${prog}
sm = rp2.StateMachine(0, blink, freq=${freq}, set_base=Pin(17))
sm.active(1)
time.sleep_ms(2)
sm.active(0)
print('done')`;
  b.clear(); b.send('\x05'); b.run(2e6); b.send(code.replace(/\n/g, '\r') + '\r'); b.run(100e6, () => b.text().includes(lastLine(code) + '\r\n=== ')); b.run(0.5e6); b.send('\x04');
  b.run(300e6, () => b.text().includes('\r\ndone\r\n'));
  const t = ev.filter(e => e[0] < 2);
  const d = t.slice(1).map((e, i) => ((e[1] - t[i][1]) / 1e3).toFixed(0));
  const sm0 = b.mcu.pio[0].machines?.[0];
  console.log('freq', freq, JSON.stringify(prog), 'changes', t.length, 'expected half-period us', 'n/a', 'first deltas us', d.slice(0, 8).join(','));
}
