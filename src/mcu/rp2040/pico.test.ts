import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BoardInputs } from '../board';
import { PICO_IO } from './pico';
import { TestConsole } from './testharness';

const inputs = (digital: Record<number, boolean> = {}, analog: Record<number, number> = {}): BoardInputs => ({
  digital: PICO_IO.map((_, i) => digital[i] === true),
  analog: PICO_IO.map((_, i) => analog[i] ?? 0),
});

/** Pins (by index) that were driven high at each event, to read a pin's history out of the drive strings. */
const history = (t: TestConsole, pin: number): { cycle: number; code: string }[] => {
  const out: { cycle: number; code: string }[] = [];
  for (const e of t.events) {
    const code = e.drives[pin];
    if (out.length === 0 || out[out.length - 1].code !== code) out.push({ cycle: e.cycle, code });
  }
  return out;
};

afterEach(() => vi.restoreAllMocks());

describe('boot and files', () => {
  it('boots to the REPL and prints 1+1', () => {
    const t = new TestConsole();
    t.boot();
    expect(t.text).toContain('MicroPython v1.29.0');
    expect(t.repl('print(1+1)')).toBe('2');
  });

  it('runs main.py from the file system, again after a reset, and sees extra modules', () => {
    const big = new Uint8Array(30000).map((_, i) => (i * 7 + (i >> 8)) & 255);
    const sum = big.reduce((a, b) => a + b, 0);
    const t = new TestConsole({
      files: { 'main.py': 'import helper\nprint("main", helper.VALUE)\n', 'helper.py': 'VALUE = 42\n', 'data.bin': big },
    });
    t.boot();
    expect(t.text).toContain('main 42');
    expect(t.repl('import os; print(sorted(os.listdir()))')).toBe("['data.bin', 'helper.py', 'main.py']");
    // A file of several blocks (CTZ list in the file system) reads back intact.
    expect(t.repl("print(sum(open('data.bin','rb').read()), len(open('data.bin','rb').read()))")).toBe(`${sum} 30000`);

    const before = t.pico.cycles;
    t.pico.reset();
    expect(t.pico.cycles).toBeLessThan(before);
    t.text = '';
    t.boot();
    expect(t.text).toContain('main 42');
  });

  it('writing to the file system fails the way the docs say (no persistent storage)', () => {
    const t = new TestConsole({ files: { 'main.py': '' } });
    t.boot();
    expect(t.repl("open('x.txt','w').write('a')")).toContain('OSError');
  });
});

describe('pins', () => {
  const blink = 'from machine import Pin\nimport time\nled = Pin(15, Pin.OUT)\nfor _ in range(60):\n    led.toggle()\n    time.sleep_ms(1)\n';

  it('reports GPIO changes as events stamped with cycles, the same in two runs', () => {
    const runOnce = () => {
      const t = new TestConsole({ files: { 'main.py': blink } });
      t.run(100);
      return t;
    };
    const a = runOnce();
    const b = runOnce();
    expect(a.events.length).toBeGreaterThan(20);
    expect(JSON.stringify(a.events)).toBe(JSON.stringify(b.events));
    const h = history(a, 15).filter((x) => x.code === 'H' || x.code === 'L');
    expect(h.length).toBeGreaterThanOrEqual(50);
    // About 1 ms between toggles (125 000 cycles) plus interpreter overhead: most intervals (not all: see the
    // note in docs/rp2040-spike.md about sleep_ms during the first 15 ms and every 55th interval).
    const gaps = h.slice(1).map((x, i) => x.cycle - h[i].cycle);
    expect(gaps.filter((d) => d > 120_000 && d < 135_000).length).toBeGreaterThanOrEqual(gaps.length - 8);
    expect(a.pico.drives()[15]).toMatch(/[HL]/);
  });

  it('time passing does not depend on how the run is sliced', () => {
    const slices = (n: number) => {
      const t = new TestConsole({ files: { 'main.py': blink } });
      for (let i = 0; i < 12_000_000 / n; i++) {
        const r = t.pico.run(n);
        t.events.push(...r.events);
      }
      return t.events.filter((e) => e.drives[15] !== 'Z').map((e) => `${e.cycle}:${e.drives[15]}`);
    };
    const a = slices(125_000);
    const b = slices(12_000);
    // Slices overshoot by whole instructions, but the stamped cycles of the events are the same.
    expect(b).toEqual(a);
  });

  it('never reads random values: unwired inputs follow their pull, outputs read back', () => {
    const t = new TestConsole();
    t.boot();
    t.repl('from machine import Pin');
    expect(t.repl('print(Pin(10, Pin.IN, Pin.PULL_UP).value(), Pin(11, Pin.IN, Pin.PULL_DOWN).value(), Pin(12, Pin.IN).value())')).toBe('1 0 0');
    expect(t.repl('o = Pin(13, Pin.OUT); o.value(1); print(o.value())')).toBe('1');
    const u = new TestConsole();
    u.boot();
    u.repl('from machine import Pin');
    expect(u.repl('print(Pin(12, Pin.IN).value(), Pin(12, Pin.IN).value())')).toBe('0 0');
  });

  it('reads the circuit levels once it reports, and fires pin interrupts', () => {
    const t = new TestConsole();
    t.boot();
    t.pico.setInputs(inputs({ 14: true }));
    t.repl('from machine import Pin');
    t.repl('n = 0');
    t.repl('exec("def h(p):\\n    global n\\n    n += 1")');
    t.repl('p = Pin(14, Pin.IN); p.irq(trigger=Pin.IRQ_FALLING, handler=h)');
    expect(t.repl('print(p.value())')).toBe('1');
    for (let i = 0; i < 3; i++) {
      t.pico.setInputs(inputs({ 14: false }));
      t.run(2);
      t.pico.setInputs(inputs({ 14: true }));
      t.run(2);
    }
    expect(t.repl('print(n, p.value())')).toBe('3 1');
  });

  it('shows pull-up, output and input codes in the drive string', () => {
    const t = new TestConsole({ files: { 'main.py': 'from machine import Pin\nPin(3, Pin.OUT).value(1)\nPin(4, Pin.OUT).value(0)\nPin(5, Pin.IN, Pin.PULL_UP)\nPin(6, Pin.IN)\n' } });
    t.run(60);
    const d = t.pico.drives();
    expect(d.length).toBe(29);
    expect([d[3], d[4], d[5], d[6]]).toEqual(['H', 'L', 'P', 'Z']);
  });
});

describe('analog, PWM and timers', () => {
  it('reads GP26..GP28 from the circuit voltage and the temperature sensor', () => {
    const t = new TestConsole();
    t.boot();
    t.repl('from machine import ADC');
    t.pico.setInputs(inputs({}, { 26: 1.65, 27: 3.3, 28: 0 }));
    const near = (s: string, want: number, tol: number) => expect(Math.abs(Number(s) - want)).toBeLessThanOrEqual(tol);
    near(t.repl('print(ADC(0).read_u16())'), 32768, 64);
    near(t.repl('print(ADC(1).read_u16())'), 65535, 64);
    near(t.repl('print(ADC(2).read_u16())'), 0, 64);
    const temp = '27 - (ADC(4).read_u16() * 3.3 / 65535 - 0.706) / 0.001721';
    near(t.repl(`print(round(${temp}, 1))`), 27, 0.6);
    t.pico.setTemperature(60);
    near(t.repl(`print(round(${temp}, 1))`), 60, 0.6);
  });

  it('generates PWM with the programmed frequency and duty', () => {
    const t = new TestConsole({ files: { 'main.py': 'from machine import PWM, Pin\np = PWM(Pin(16), freq=1000, duty_u16=16384)\n' } });
    t.run(60);
    const h = history(t, 16).filter((x) => x.code === 'H' || x.code === 'L');
    expect(h.length).toBeGreaterThan(20);
    const last = h.slice(-9);
    const first = last[0].code === 'H' ? 0 : 1; // index of a rising edge
    const period = last[first + 2].cycle - last[first].cycle;
    const high = last[first + 1].cycle - last[first].cycle;
    expect(Math.abs(period - 125_000)).toBeLessThanOrEqual(10);
    expect(Math.abs(high - 31_250)).toBeLessThanOrEqual(10);
  });

  it('runs machine.Timer callbacks from emulated time', () => {
    const t = new TestConsole();
    t.boot();
    t.repl('from machine import Timer');
    t.repl('n = 0');
    t.repl('exec("def cb(t):\\n    global n\\n    n += 1")');
    t.repl('tm = Timer(period=10, mode=Timer.PERIODIC, callback=cb)');
    t.run(105);
    expect(t.repl('print(n)')).toMatch(/^(10|11)$/);
    t.repl('tm.deinit()');
  });
});

describe('serial', () => {
  const uartMain = 'from machine import UART, Pin\nu = UART(0, baudrate=115200, tx=Pin(0), rx=Pin(1))\nu.write(b"hi")\n';

  it('UART works (no TX interrupt hang): output reaches the uart0 port, input arrives frame by frame', () => {
    const t = new TestConsole({ files: { 'main.py': uartMain } });
    t.boot();
    expect(t.serial.uart0).toEqual([104, 105]);
    expect(t.pico.serialBaud('uart0')).toBe(115200);
    expect(t.pico.serialBaud('uart1')).toBeNull();
    t.pico.sendSerial('uart0', [65, 66, 67]);
    expect(t.pico.serialRxPending('uart0')).toBe(2);
    t.run(2);
    expect(t.repl('print(u.read())')).toBe("b'ABC'");
  });

  it('drops bytes for a receiver that is off and ignores unknown ports', () => {
    const t = new TestConsole();
    t.boot();
    t.pico.sendSerial('uart1', [1, 2]);
    t.pico.sendSerial('nope', [3]);
    t.run(5);
    expect(t.pico.serialRxPending('uart1')).toBe(0);
    expect(t.repl('print(1)')).toBe('1');
  });
});

describe('I2C', () => {
  it('talks to bus devices, scans, probes with zero-length writes and NACKs like MicroPython', () => {
    const t = new TestConsole();
    let wrote: number[] = [];
    t.pico.i2c[0].attach({ address: 0x48, write: (b) => (wrote.push(b), true), read: () => 0x5a });
    t.boot();
    t.repl('from machine import I2C, Pin');
    t.repl('i = I2C(0, sda=Pin(0), scl=Pin(1), freq=100000)');
    expect(t.repl('print(i.scan())')).toBe('[72]');
    expect(t.repl('print(i.writeto(0x48, b""))')).toBe('0');
    expect(t.repl('i.writeto(0x49, b"")')).toContain('ENODEV');
    expect(t.repl('print(i.writeto(0x48, b"\\x01\\x02"))')).toBe('2');
    expect(wrote).toEqual([1, 2]);
    expect(t.repl('print(list(i.readfrom(0x48, 3)))')).toBe('[90, 90, 90]');
    expect(t.repl('i.writeto(0x50, b"x")')).toContain('EIO');
    // Still usable after a NACK.
    expect(t.repl('print(list(i.readfrom_mem(0x48, 5, 2)))')).toBe('[90, 90]');
    wrote = [];
  });

  it('serves SoftI2C on the same pins', () => {
    const t = new TestConsole();
    t.pico.i2c[1].attach({ address: 0x20, write: () => true, read: () => 0xa5 });
    t.boot();
    t.repl('from machine import SoftI2C, Pin');
    t.repl('s = SoftI2C(scl=Pin(3), sda=Pin(2))');
    expect(t.repl('print(s.scan())')).toBe('[32]');
    expect(t.repl('print(list(s.readfrom(0x20, 2)))')).toBe('[165, 165]');
  });
});

describe('SPI', () => {
  it('exchanges bytes with a handler', () => {
    const t = new TestConsole();
    const seen: number[] = [];
    t.pico.spi[0].setHandler((b) => (seen.push(b), b ^ 0xff));
    t.boot();
    t.repl('from machine import SPI, Pin');
    t.repl('s = SPI(0, baudrate=1000000, sck=Pin(2), mosi=Pin(3), miso=Pin(4))');
    expect(t.repl('b = bytearray(3); s.write_readinto(b"\\x01\\x02\\x03", b); print(list(b))')).toBe('[254, 253, 252]');
    expect(seen).toEqual([1, 2, 3]);
  });
});

describe('unsupported features', () => {
  it('stops at _thread with one visible message and no log flood', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const seen: string[] = [];
    const t = new TestConsole({ onWarning: (w) => seen.push(w.feature) });
    t.boot();
    t.send('import _thread\r_thread.start_new_thread(print, ("x",))\r');
    t.run(300);
    const said = Buffer.from(t.serial.usb).toString('latin1');
    expect(t.pico.stopped).toBe(true);
    expect(seen).toEqual(['second-core']);
    expect(t.pico.warnings()).toHaveLength(1);
    expect(said.match(/\[Gatehouse\]/g)).toHaveLength(1);
    expect(warn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    expect(t.pico.diagnostics().size).toBeLessThanOrEqual(64);
    // Time still advances, a reset brings the board back.
    const c = t.pico.cycles;
    t.run(10);
    expect(t.pico.cycles).toBeGreaterThan(c);
    t.pico.reset();
    expect(t.pico.stopped).toBe(false);
    t.text = '';
    t.boot();
    expect(t.repl('print(2+2)')).toBe('4');
  });

  it('does not start PIO state machines (no wall-clock timer) and says so once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const t = new TestConsole();
    t.boot();
    t.repl('import rp2\nfrom machine import Pin');
    t.repl('exec("@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)\\ndef blink():\\n    set(pins, 1)\\n    set(pins, 0)")');
    t.events.length = 0;
    t.repl('sm = rp2.StateMachine(0, blink, freq=2000, set_base=Pin(25))');
    t.repl('sm.active(1)');
    t.repl('sm.active(0)');
    t.repl('sm.active(1)');
    t.run(50);
    expect(t.pico.warnings().map((w) => w.feature)).toEqual(['pio']);
    expect(Buffer.from(t.serial.usb).toString('latin1').match(/\[Gatehouse\]/g)).toHaveLength(1);
    expect(t.events.filter((e) => e.drives[25] === 'H')).toHaveLength(0);
    expect(warn).not.toHaveBeenCalled();
    const pio = (t.pico as unknown as { mcu: { pio: { runTimer: unknown }[] } }).mcu.pio;
    expect(pio.every((p) => p.runTimer === null)).toBe(true);
  });
});

describe('reset', () => {
  it('machine.reset() rebuilds the chip and the cycle count goes on', () => {
    const t = new TestConsole({ files: { 'main.py': 'print("up")\n' } });
    t.boot();
    expect(t.text).toContain('up');
    const before = t.pico.cycles;
    t.text = '';
    t.send('import machine; machine.reset()\r');
    t.run(30);
    expect(t.pico.cycles).toBeGreaterThan(before);
    t.boot();
    expect(t.text).toContain('up');
    expect(t.repl('print(3*3)')).toBe('9');
  });

  it('reset() reports the pins as idle again and drops queued input', () => {
    const t = new TestConsole({ files: { 'main.py': 'from machine import Pin\nPin(3, Pin.OUT).value(1)\n' } });
    t.run(60);
    expect(t.pico.drives()[3]).toBe('H');
    t.pico.sendSerial('usb', [1, 2, 3]);
    t.pico.reset();
    expect(t.pico.drives()[3]).toBe('Z');
    expect(t.pico.serialRxPending('usb')).toBe(0);
    expect(t.pico.cycles).toBe(0);
  });
});
