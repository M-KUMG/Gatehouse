import { boardWithMain } from './lib2.mjs';
const SRC = `
from machine import Pin
import time
led = Pin(15, Pin.OUT)
for i in range(4):
    led.toggle(); time.sleep_ms(1)
for i in range(4):
    led.toggle(); time.sleep_us(100)
for i in range(4):
    led.toggle()
print("done")
`;
function run() {
  const b = boardWithMain(SRC, { pins: [15] });
  b.run(1e9, () => b.text().includes('done'));
  return b;
}
const r1 = run(), r2 = run();
const fmt = (b) => b.events.map(([p, s, o, ns]) => `${Math.round(ns/8)}:${s}`).join(' ');
console.log(fmt(r1)); 
console.log('deltas us:', r1.events.slice(1).map((e,i)=> ((e[3]-r1.events[i][3])/1000).toFixed(2)).join(' '));
console.log('run2 identical:', JSON.stringify(r1.events) === JSON.stringify(r2.events), 'run1 events', r1.events.length);
// Speed: tight loop for N emulated seconds
const SPEED = `
from machine import Pin
led = Pin(15, Pin.OUT)
i = 0
while True:
    i += 1
    if i & 0xff == 0: led.toggle()
`;
const b = boardWithMain(SPEED, { pins: [15] });
b.run(20e6); // warmup past boot
for (const emuMs of [200, 500]) {
  const c0 = b.cycleCount(), w0 = process.hrtime.bigint(), i0 = b.instr;
  b.run(emuMs * 1e6);
  const w = Number(process.hrtime.bigint() - w0) / 1e9;
  console.log(`emu ${emuMs} ms: wall ${w.toFixed(3)} s, ${((b.cycleCount()-c0)/w/1e6).toFixed(1)} MHz emulated (${((b.cycleCount()-c0)/1e6/ (emuMs*1e-3*125)).toFixed(2)}x of real), ${((b.instr-i0)/w/1e6).toFixed(1)} Minstr/s`);
}
// idle (sleep) speed
const IDLE = `
import time
while True: time.sleep_ms(10)
`;
const c = boardWithMain(IDLE); c.run(20e6);
const w0 = process.hrtime.bigint(); c.run(2e9); console.log('idle 2 emu-s took wall', Number(process.hrtime.bigint()-w0)/1e9, 's');
