import { boardWithMain } from './lib2.mjs';
const SRC = `
from machine import Pin
import time
led = Pin(15, Pin.OUT)
t=[]
for i in range(4):
    led.toggle(); a=time.ticks_us(); time.sleep_ms(1); t.append(time.ticks_diff(time.ticks_us(),a))
for i in range(4):
    led.toggle(); a=time.ticks_us(); time.sleep_us(100); t.append(time.ticks_diff(time.ticks_us(),a))
for i in range(4):
    led.toggle()
print(t)
`;
const b = boardWithMain(SRC, { pins: [15] });
b.run(100e6);
console.log(b.connected, JSON.stringify(b.text()));
console.log(b.events.map(e=>[e[1],Math.round(e[3]/8)].join(':')).join(' '));
