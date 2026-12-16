const lastLine = (c) => c.split('\n').filter(Boolean).pop();
import { createBoard } from './lib.mjs';
import { I2CMode } from 'rp2040js';

function fresh() {
  const b = createBoard();
  b.run(5e9, () => b.connected); b.send('\r\n'); b.run(150e6, () => b.text().includes('>>>'));
  curB = b; return b;
}
// run python code in paste mode, return printed output (or traceback); limit = emulated ms
function py(b, code, limitMs = 500, hostStep) {
  b.clear();
  b.send('\x05'); b.run(2e6);
  b.send(code.replace(/\n/g, '\r') + '\r'); b.run(100e6, () => b.text().includes(lastLine(code) + '\r\n=== ')); b.run(0.5e6);
  b.send('\x04');
  const t0 = b.clock.nanos;
  const done = () => /\r\n>>> $/.test(b.text());
  if (hostStep) hostStep();
  const ok = b.run(limitMs * 1e6, done);
  if (!ok) { b.send('\x03'); b.run(20e6); }
  const txt = b.text().replace(/^[\s\S]*?\r\n=== \r\n?/, '').split('\r\n').filter(l => !l.startsWith('=== ') && !l.includes('paste mode')).join(' | ');
  return (ok ? '' : '[TIMEOUT/hang -> Ctrl-C] ') + txt.slice(0, 400);
}
let curB; const show = (name, r) => console.log(`\n## ${name}\n${r}` + (curB && (curB.logs.warn+curB.logs.error) ? `\n[emulator logs: warn=${curB.logs.warn} error=${curB.logs.error}; e.g. ${curB.logs.first[0]}]` : ''));

// --- I2C: no device, then virtual device at 0x48 (register-style: write reg, read 2 bytes)
{
  const b = fresh();
  show('I2C scan, no host handlers wired (default)', py(b, `from machine import I2C, Pin
i2c = I2C(0, sda=Pin(0), scl=Pin(1), freq=400000)
print(1)`, 200));
  // attach virtual device 0x48 on i2c[0]
  const i2c = b.mcu.i2c[0]; let addr = 0, mode, wr = [], rdIdx = 0;
  const log = [];
  i2c.onStart = () => i2c.completeStart();
  i2c.onConnect = (a, m) => { addr = a; mode = m; log.push(['conn', a, m]); i2c.completeConnect(a === 0x48); };
  i2c.onWriteByte = (v) => { wr.push(v); i2c.completeWrite(true); };
  i2c.onReadByte = () => { i2c.completeRead(0xa0 + rdIdx++); };
  i2c.onStop = () => { i2c.completeStop(); };
  show('I2C with virtual device 0x48: writeto/readfrom (scan excluded: hangs)', py(b, `print(i2c.writeto(0x48, b'a'))
i2c.writeto(0x48, b'\\x01\\x02')
print(list(i2c.readfrom(0x48, 3)))
print(list(i2c.readfrom_mem(0x48, 0x10, 2)))
try:
    i2c.writeto(0x50, b'x')
except OSError as e:
    print('NACK ok', e)`));
  console.log('host saw written bytes', wr);
}
// --- SPI loopback / host device
{
  const b = fresh();
  const spi = b.mcu.spi[0]; const seen = [];
  spi.onTransmit = (v) => { seen.push(v); spi.completeTransmit(v ^ 0xff); };
  show('SPI0 write/write_readinto with host device (echo ^0xFF)', py(b, `from machine import SPI, Pin
s = SPI(0, baudrate=1000000, sck=Pin(2), mosi=Pin(3), miso=Pin(4))
s.write(b'\\x01\\x02')
r = bytearray(3)
s.write_readinto(b'\\x10\\x20\\x30', r)
print(list(r), s)`));
  console.log('host saw SPI bytes', seen);
}
// --- PWM: pin events + frequency
{
  const b = fresh(); const ev = [];
  b.mcu.gpio[16].addListener((s) => ev.push([s, b.clock.nanos]));
  show('PWM 1 kHz 25%', py(b, `from machine import PWM, Pin
p = PWM(Pin(16), freq=1000, duty_u16=16384)
print(p.freq(), p.duty_u16())`, 500, null));
  b.run(20e6);
  const hi = ev.filter(e => e[0] === 1).map(e => e[1]), lo = ev.filter(e => e[0] === 0).map(e => e[1]);
  const periods = hi.slice(1).map((t, i) => (t - hi[i]) / 1000).slice(-3);
  const f = lo.find(t => t > hi[hi.length - 2]);
  console.log('gpio16 events', ev.length, 'last rising periods us', periods, 'high time us', ((f - hi[hi.length - 2]) / 1000).toFixed(1));
}
// --- ADC
{
  const b = fresh();
  b.mcu.adc.channelValues[0] = 2048; b.mcu.adc.channelValues[1] = 4095;
  show('ADC GP26/GP27 read_u16 (host sets 2048 / 4095)', py(b, `from machine import ADC
print(ADC(26).read_u16(), ADC(27).read_u16())`));
  // temp sensor: 27 - (V-0.706)/0.001721 ; want 25C -> V = 0.706+2*0.001721=0.70944 -> raw = V/3.3*4096
  b.mcu.adc.channelValues[4] = Math.round(0.70944 / 3.3 * 4096);
  show('ADC temp sensor ch4 (host sets raw for 25C)', py(b, `from machine import ADC
s = ADC(4)
v = s.read_u16() * 3.3 / 65535
print('temp C', round(27 - (v - 0.706) / 0.001721, 1))`));
}
// --- UART
{
  const b = fresh(); const tx = [];
  b.mcu.uart[0].onByte = (v) => tx.push(v);
  b.mcu.uart[0].checkInterrupts = function () { this.rp2040.setInterrupt(this.irq, !!(this.interruptStatus & this.interruptMask & ~0x20)); };
  show('UART0 (host patch: TX irq not asserted) write', py(b, `from machine import UART, Pin
import time
u = UART(0, baudrate=115200, tx=Pin(0), rx=Pin(1))
u.write(b'hello')
time.sleep_ms(5)
print('rx before feed', u.read())`, 500));
  b.mcu.uart[0].feedByte(104); b.mcu.uart[0].feedByte(105);
  show('UART0 read after host feed', py(b, `print('rx', u.read())`));
  console.log('host saw UART tx', Buffer.from(tx).toString());
}
// --- time
{
  const b = fresh();
  show('time', py(b, `import time
a = time.ticks_ms(); time.sleep_ms(50); d = time.ticks_diff(time.ticks_ms(), a)
a = time.ticks_us(); time.sleep_us(500); e = time.ticks_diff(time.ticks_us(), a)
a = time.ticks_us(); time.sleep(0.01); f = time.ticks_diff(time.ticks_us(), a)
print(d, e, f, time.time())`));
}
// --- Timer
{
  const b = fresh();
  show('machine.Timer periodic 10ms for 100ms + one-shot', py(b, `from machine import Timer
import time
n = [0]; m = [0]
def cb(t): n[0] += 1
def cb2(t): m[0] += 1
t = Timer(period=10, mode=Timer.PERIODIC, callback=cb)
t2 = Timer(period=20, mode=Timer.ONE_SHOT, callback=cb2)
time.sleep_ms(105)
t.deinit()
print(n[0], m[0])`));
}
// --- _thread / core1
{
  const b = fresh();
  const realLog = console.log, realErr = console.error, realWarn = console.warn; let spam = 0; const sink = (m) => { if (String(m).startsWith('Read from invalid SIO')) spam++; else realLog(m); }; console.log = console.error = console.warn = sink;
  show('_thread.start_new_thread (core 1)', py(b, `import _thread, time
x = [0]
def w():
    while True:
        x[0] += 1
        time.sleep_ms(1)
_thread.start_new_thread(w, ())
time.sleep_ms(50)
print('thread counter', x[0])`, 300));
  console.log = realLog; console.error = realErr; console.warn = realWarn; console.log('emulator console spam lines (invalid SIO reads):', spam);
}
// --- PIO
{
  const b = fresh(); const ev = [];
  b.mcu.gpio[17].addListener((s) => ev.push([s, b.clock.nanos]));
  show('rp2.PIO blink (asm_pio, 1 kHz)', py(b, `import rp2
from machine import Pin
@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    set(pins, 1) [31]
    nop() [31]
    set(pins, 0) [31]
    nop() [31]
sm = rp2.StateMachine(0, blink, freq=10000, set_base=Pin(17))
sm.active(1)
import time; time.sleep_ms(10)
sm.active(0)
print('pio ok')`, 300));
  const t = ev.map(e => e[0] + '@' + (e[1] / 1000).toFixed(0)).slice(0, 8);
  console.log('gpio17 events', ev.length, t.join(' '));
}
// --- Pin IRQ
{
  const b = fresh();
  show('Pin IRQ falling edge (host drives GP14)', py(b, `from machine import Pin
import time
c = [0]
def h(p): c[0] += 1
p = Pin(14, Pin.IN, Pin.PULL_UP)
p.irq(h, trigger=Pin.IRQ_FALLING)
print('level', p.value())`));
  // host toggles pin 3 times, advancing emulated time between
  const g = b.mcu.gpio[14];
  for (let i = 0; i < 3; i++) { g.setInputValue(false); b.run(1e6); g.setInputValue(true); b.run(1e6); }
  show('IRQ count after 3 host falling edges', py(b, `print('irq count', c[0], 'level', p.value())`));
  // input read of pin driven by host
  g.setInputValue(false);
  show('Pin.value() reflects host-driven level', py(b, `print(p.value())`));
}
// --- extras
{
  const b = fresh();
  show('misc', py(b, `import machine, sys
print(machine.freq(), machine.unique_id().hex())
from machine import WDT, RTC
print(RTC().datetime())`));
}
