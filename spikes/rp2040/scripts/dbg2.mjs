import { boardWithMain } from './lib2.mjs';
const SRC = `
from machine import Pin
import time
led = Pin(15, Pin.OUT)
for i in range(30):
    led.toggle(); time.sleep_ms(1)
`;
for (const noUsb of [false, true]) {
  const b = boardWithMain(SRC, { pins: [15], noUsb });
  b.run(60e6);
  const ev = b.events.filter(e=>e[1]<2);
  console.log('noUsb', noUsb, 'deltas us:', ev.slice(1).map((e,i)=>((e[3]-ev[i][3])/1000).toFixed(0)).join(' '));
}
