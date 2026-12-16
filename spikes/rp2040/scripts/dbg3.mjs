import { boardWithMain } from './lib2.mjs';
const SRC = `
from machine import Pin
import time
led = Pin(15, Pin.OUT)
for i in range(400):
    led.toggle(); time.sleep_ms(2)
`;
const runs = [];
for (let k = 0; k < 2; k++) {
  const b = boardWithMain(SRC, { pins: [15] });
  b.run(1e9, () => b.events.length > 400);
  runs.push(b.events);
}
const ev = runs[0].filter(e=>e[1]<2);
const d = ev.slice(1).map((e,i)=>Math.round((e[3]-ev[i][3])/1000));
const odd = d.map((x,i)=>[i,x]).filter(([i,x])=>x<2000||x>2100);
console.log('toggles', ev.length, 'anomalous intervals (index,us):', JSON.stringify(odd));
console.log('run2 identical', JSON.stringify(runs[0])===JSON.stringify(runs[1]));
