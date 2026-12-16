// The open boot ROM (public/firmware/rp2040/bootrom-open.bin, source in
// firmware-src/rp2040-bootrom): its function and soft-float tables are called on the emulated
// core and compared with JavaScript's IEEE arithmetic, then MicroPython prints float maths.
import { describe, expect, it } from 'vitest';
import { RP2040 } from 'rp2040js';
import { loadAssets, TestConsole } from './testharness';

const rom = loadAssets().bootrom;
const romWords = new Uint32Array(rom.buffer, rom.byteOffset, rom.byteLength / 4);

const dv = new DataView(new ArrayBuffer(8));
const f2u = (f: number): number => (dv.setFloat32(0, f, true), dv.getUint32(0, true));
const u2f = (u: number): number => (dv.setUint32(0, u >>> 0, true), dv.getFloat32(0, true));
const d2w = (d: number): [number, number] => (dv.setFloat64(0, d, true), [dv.getUint32(0, true), dv.getUint32(4, true)]);
const w2d = (lo: number, hi: number): number => (dv.setUint32(0, lo >>> 0, true), dv.setUint32(4, hi >>> 0, true), dv.getFloat64(0, true));

const mcu = new RP2040();
mcu.loadBootrom(romWords);
const core = mcu.core;
const RET = 0x20001000;
mcu.sram[0x1000] = 0xfe; // b .
mcu.sram[0x1001] = 0xe7;

/** Call a ROM function (address with the Thumb bit) with up to four register arguments. */
function call(addr: number, ...args: number[]): { r0: number; r1: number; N: boolean; Z: boolean } {
  core.registers.fill(0);
  args.forEach((a, i) => (core.registers[i] = a >>> 0));
  core.registers[3] = args[3] ?? 0x5a5a5a5a; // r3 is checked below for the compare functions
  core.SP = 0x20040000;
  core.registers[14] = RET | 1;
  core.PC = addr & ~1;
  for (let i = 0; i < 400000 && core.PC !== RET; i++) mcu.step();
  if (core.PC !== RET) throw new Error(`ROM function ${addr.toString(16)} did not return`);
  return { r0: core.registers[0], r1: core.registers[1], N: core.N, Z: core.Z };
}

function lookupData(code: string): number {
  const base = rom[0x16] | (rom[0x17] << 8);
  for (let p = base; ; p += 4) {
    const c = rom[p] | (rom[p + 1] << 8);
    if (c === 0) throw new Error(`data code ${code} not found`);
    if (String.fromCharCode(c & 255, c >> 8) === code) return rom[p + 2] | (rom[p + 3] << 8);
  }
}
function lookupFunc(code: string): number {
  const base = rom[0x14] | (rom[0x15] << 8);
  for (let p = base; ; p += 4) {
    const c = rom[p] | (rom[p + 1] << 8);
    if (c === 0) throw new Error(`function code ${code} not found`);
    if (String.fromCharCode(c & 255, c >> 8) === code) return rom[p + 2] | (rom[p + 3] << 8);
  }
}
const sfTable = lookupData('SF');
const sdTable = lookupData('SD');
const entry = (table: number, offset: number): number => romWords[(table + offset) >> 2] >>> 0;
// Offsets in sftable.h; the entries above SF_TABLE_FLN follow the order of the ROM source.
const SF = { fadd: 0, fsub: 4, fmul: 8, fdiv: 12, fcmp: 0x10, fcmpFlags: 0x14, fsqrt: 0x18, f2i: 0x1c, f2fix: 0x20, f2u: 0x24, f2ufix: 0x28, i2f: 0x2c, fix2f: 0x30, u2f: 0x34, ufix2f: 0x38, cos: 0x3c, sin: 0x40, tan: 0x44, exp: 0x4c, ln: 0x50, cmpCombined: 0x54, atan2: 0x58, i642f: 0x5c, fix642f: 0x60, u642f: 0x64, ufix642f: 0x68, f2i64: 0x6c, f2fix64: 0x70, f2u64: 0x74, f2ufix64: 0x78, f2d: 0x7c };

const fcall = (off: number, ...a: number[]): number => u2f(call(entry(sfTable, off), ...a.map(f2u)).r0);
const dcall = (off: number, ...a: number[]): number => {
  const r = call(entry(sdTable, off), ...a.flatMap((x) => d2w(x)));
  return w2d(r.r0, r.r1);
};
const ulp = (a: number, b: number): number => Math.abs(f2u(a) - f2u(b));

const FLOATS = [0, 1, -1, 0.5, 3.14159274, -2.71828175, 1e-3, 123456.789, -7.25e8, 1e20, 3.4e38, 1.17549435e-38, 65535.5, 0.1, 0.3333333];

describe('boot ROM image', () => {
  it('is 16 KiB with the magic, the B1 version byte and no mufplib text', () => {
    expect(rom.length).toBe(16384);
    expect(String.fromCharCode(rom[0x10], rom[0x11])).toBe('Mu');
    expect(rom[0x13]).toBe(2);
    const text = Buffer.from(rom).toString('latin1');
    expect(text).not.toContain('mufp');
    expect(text).not.toContain('Raspberry');
  });

  it('has the function codes pico-sdk and MicroPython look up', () => {
    for (const code of ['P3', 'R3', 'L3', 'T3', 'MS', 'S4', 'MC', 'C4', 'UB', 'DT', 'DE', 'WV', 'IF', 'EX', 'RE', 'RP', 'FC', 'CX', 'EC']) {
      expect(lookupFunc(code), code).toBeGreaterThan(0);
    }
    expect(rom[lookupData('FZ')]).toBe(32);
  });

  it('bit helpers and memcpy/memset work', () => {
    expect(call(lookupFunc('P3'), 0xf0f0f0f0).r0).toBe(16);
    expect(call(lookupFunc('L3'), 1).r0).toBe(31);
    expect(call(lookupFunc('T3'), 8).r0).toBe(3);
    expect(call(lookupFunc('R3'), 1).r0 >>> 0).toBe(0x80000000);
    mcu.sram.fill(0, 0x2000, 0x2040);
    call(lookupFunc('MS'), 0x20002001, 0xab, 5);
    expect([...mcu.sram.subarray(0x2000, 0x2008)]).toEqual([0, 0xab, 0xab, 0xab, 0xab, 0xab, 0, 0]);
    mcu.sram.set([1, 2, 3, 4, 5, 6, 7, 8, 9], 0x2010);
    call(lookupFunc('MC'), 0x20002021, 0x20002011, 7);
    expect([...mcu.sram.subarray(0x2020, 0x2029)]).toEqual([0, 2, 3, 4, 5, 6, 7, 8, 0]);
  });
});

describe('single precision table', () => {
  it('+ - * / are correctly rounded (bit-exact with JavaScript)', () => {
    for (const a of FLOATS) {
      for (const b of FLOATS) {
        const f = Math.fround;
        expect(f2u(fcall(SF.fadd, a, b)), `${a}+${b}`).toBe(f2u(f(f(a) + f(b))));
        expect(f2u(fcall(SF.fsub, a, b)), `${a}-${b}`).toBe(f2u(f(f(a) - f(b))));
        expect(f2u(fcall(SF.fmul, a, b)), `${a}*${b}`).toBe(f2u(f(f(a) * f(b))));
        if (b !== 0) expect(f2u(fcall(SF.fdiv, a, b)), `${a}/${b}`).toBe(f2u(f(f(a) / f(b))));
      }
    }
    expect(fcall(SF.fdiv, 1, 0)).toBe(Infinity);
    expect(fcall(SF.fdiv, -1, 0)).toBe(-Infinity);
    expect(fcall(SF.fdiv, 0, 0)).toBeNaN();
    expect(fcall(SF.fadd, 3.4e38, 3.4e38)).toBe(Infinity);
  });

  it('sqrt, sin, cos, tan, exp, ln, atan2 agree with Math within 1 ulp', () => {
    const f = Math.fround;
    for (const a of [0, 0.25, 1, 2, 3.14159274, 100, 12345.678, 1e10, 1e-10]) {
      expect(ulp(fcall(SF.fsqrt, a), f(Math.sqrt(f(a)))), `sqrt ${a}`).toBe(0);
    }
    for (const a of [0, 0.1, 0.5, 1, 1.5707964, 2, 3.14159274, -1, -3, 10, 100, 1000.5, -250.25, 1e5]) {
      expect(ulp(fcall(SF.sin, a), f(Math.sin(f(a)))), `sin ${a}`).toBeLessThanOrEqual(1);
      expect(ulp(fcall(SF.cos, a), f(Math.cos(f(a)))), `cos ${a}`).toBeLessThanOrEqual(1);
      if (Math.abs(Math.cos(a)) > 1e-3) expect(ulp(fcall(SF.tan, a), f(Math.tan(f(a)))), `tan ${a}`).toBeLessThanOrEqual(2);
    }
    for (const a of [0, 0.5, 1, -1, 2.5, 10, -10, 50, -50, 88, -80, 0.001]) {
      expect(ulp(fcall(SF.exp, a), f(Math.exp(f(a)))), `exp ${a}`).toBeLessThanOrEqual(1);
    }
    for (const a of [1, 2, 0.5, 10, 100, 1e-5, 12345.6, 3.4e38]) {
      expect(ulp(fcall(SF.ln, a), f(Math.log(f(a)))), `ln ${a}`).toBeLessThanOrEqual(1);
    }
    for (const [y, x] of [[1, 1], [1, -1], [-1, -1], [-1, 1], [0, -1], [1, 0], [0.5, 2], [100, 0.01]]) {
      expect(ulp(fcall(SF.atan2, y, x), f(Math.atan2(y, x))), `atan2 ${y},${x}`).toBeLessThanOrEqual(1);
    }
    expect(fcall(SF.exp, 100)).toBe(Infinity);
    expect(fcall(SF.exp, -200)).toBe(0);
    expect(fcall(SF.ln, 0)).toBe(-Infinity);
    expect(fcall(SF.ln, -1)).toBeNaN();
    expect(fcall(SF.fsqrt, -4)).toBeNaN();
    expect(fcall(SF.sin, Infinity)).toBeNaN();
  });

  it('converts to and from integers and fixed point, rounding towards minus infinity', () => {
    const i = (off: number, ...a: number[]): number => call(entry(sfTable, off), ...a).r0 | 0;
    const u = (off: number, ...a: number[]): number => call(entry(sfTable, off), ...a).r0 >>> 0;
    expect(i(SF.f2i, f2u(3.9))).toBe(3);
    expect(i(SF.f2i, f2u(-3.1))).toBe(-4);
    expect(i(SF.f2i, f2u(-0.5))).toBe(-1);
    expect(i(SF.f2i, f2u(3e10))).toBe(0x7fffffff);
    expect(i(SF.f2i, f2u(-3e10))).toBe(-0x80000000);
    expect(i(SF.f2fix, f2u(1.5), 8)).toBe(384);
    expect(i(SF.f2fix, f2u(-1.5), 8)).toBe(-384);
    expect(u(SF.f2u, f2u(4e9))).toBe(4e9);
    expect(u(SF.f2u, f2u(-1))).toBe(0);
    expect(u(SF.f2u, f2u(1e12))).toBe(0xffffffff);
    expect(u(SF.f2ufix, f2u(2.5), 4)).toBe(40);
    expect(u2f(call(entry(sfTable, SF.i2f), -5).r0)).toBe(-5);
    expect(u2f(call(entry(sfTable, SF.i2f), 16777217).r0)).toBe(16777216); // ties to even
    expect(u2f(call(entry(sfTable, SF.i2f), 16777219).r0)).toBe(16777220);
    expect(u2f(call(entry(sfTable, SF.fix2f), 384, 8).r0)).toBe(1.5);
    expect(u2f(call(entry(sfTable, SF.u2f), 0xffffffff).r0)).toBe(4294967296);
    expect(u2f(call(entry(sfTable, SF.ufix2f), 40, 4).r0)).toBe(2.5);
    // 64-bit: 2^53 + 2^29 + 1 must round up (a double rounding would round to even)
    const big = 2n ** 53n + 2n ** 29n + 1n;
    const lo = Number(big & 0xffffffffn);
    const hi = Number(big >> 32n);
    // (JavaScript's own Number(big) rounds twice and would give ...000, the correct result is ...001)
    expect(f2u(u2f(call(entry(sfTable, SF.u642f), lo, hi).r0))).toBe(0x5a000001);
    expect(u2f(call(entry(sfTable, SF.i642f), 0xfffffffb, 0xffffffff).r0)).toBe(-5);
    const r = call(entry(sfTable, SF.f2i64), f2u(-3e10));
    expect(BigInt(r.r1 | 0) * 2n ** 32n + BigInt(r.r0)).toBe(BigInt(Math.floor(Math.fround(-3e10))));
    const r2 = call(entry(sfTable, SF.f2fix64), f2u(1.5), 20);
    expect(BigInt(r2.r1 | 0) * 2n ** 32n + BigInt(r2.r0)).toBe(1572864n);
    expect(dcall(0, 0, 0)).toBe(0);
    expect(w2d(call(entry(sfTable, SF.f2d), f2u(0.1)).r0, call(entry(sfTable, SF.f2d), f2u(0.1)).r1)).toBe(Math.fround(0.1));
  });

  it('compares: -1, 0, 1 in r0, flags from r0, r3 kept by the combined variant', () => {
    const fast = (a: number, b: number) => call(entry(sfTable, SF.fcmp), f2u(a), f2u(b));
    expect(fast(1, 2).r0 | 0).toBe(-1);
    expect(fast(2, 1).r0 | 0).toBe(1);
    expect(fast(2, 2).r0 | 0).toBe(0);
    expect(fast(-2, -1).r0 | 0).toBe(-1);
    expect(fast(-1, -2).r0 | 0).toBe(1);
    expect(fast(0, -0).r0 | 0).toBe(0);
    expect(fast(-1, 1).r0 | 0).toBe(-1);
    expect(fast(1, 2).N).toBe(true);
    expect(fast(2, 2).Z).toBe(true);
    const comb = call(entry(sfTable, SF.cmpCombined), f2u(1), f2u(2), 0, 0x12345678);
    expect(comb.r0 | 0).toBe(-1);
    expect(core.registers[3]).toBe(0x12345678);
    const dfast = (a: number, b: number) => call(entry(sdTable, SF.fcmp), ...d2w(a), ...d2w(b));
    expect(dfast(1, 2).r0 | 0).toBe(-1);
    expect(dfast(-1, -2).r0 | 0).toBe(1);
    expect(dfast(5, 5).Z).toBe(true);
  });
});

describe('double precision table', () => {
  const D = [0, 1, -1, 0.1, Math.PI, -Math.E, 1e-300, 1.2345678901234567e100, -3e200, 2 ** 52, 123456789.123456789];
  it('+ - * / and sqrt are bit-exact with JavaScript', () => {
    for (const a of D) {
      for (const b of D) {
        expect(dcall(SF.fadd, a, b), `${a}+${b}`).toBe(a + b);
        expect(dcall(SF.fsub, a, b), `${a}-${b}`).toBe(a - b);
        expect(dcall(SF.fmul, a, b), `${a}*${b}`).toBe(a * b);
        if (b !== 0) expect(dcall(SF.fdiv, a, b), `${a}/${b}`).toBe(a / b);
      }
      if (a >= 0) expect(dcall(SF.fsqrt, a), `sqrt ${a}`).toBe(Math.sqrt(a));
    }
  });

  it('trigonometry, exp and ln agree with Math to a few ulp', () => {
    const near = (x: number, y: number, tol = 4e-16): void => {
      expect(Math.abs(x - y) <= tol * Math.max(1, Math.abs(y)), `${x} vs ${y}`).toBe(true);
    };
    for (const a of [0, 0.1, 0.5, 1, 1.5707963267948966, 2, Math.PI, -1, -3, 10, 100, 1000.5, -250.25, 1e5, 1e6]) {
      near(dcall(SF.sin, a), Math.sin(a));
      near(dcall(SF.cos, a), Math.cos(a));
      if (Math.abs(Math.cos(a)) > 1e-3) near(dcall(SF.tan, a), Math.tan(a), 2e-15);
    }
    for (const a of [0, 1, -1, 10, -10, 100, 700]) near(dcall(SF.exp, a), Math.exp(a), 2e-15);
    for (const a of [1, 2, 0.5, 10, 1e-5, 12345.6, 1e300]) near(dcall(SF.ln, a), Math.log(a), 2e-15);
    for (const [y, x] of [[1, 1], [1, -1], [-1, -1], [-1, 1], [0, -1], [1, 0]]) near(dcall(SF.atan2, y, x), Math.atan2(y, x));
  });

  it('converts to and from integers, fixed point and float', () => {
    const di = (off: number, x: number, ...rest: number[]) => call(entry(sdTable, off), ...d2w(x), ...rest);
    expect(di(SF.f2i, -3.1).r0 | 0).toBe(-4);
    expect(di(SF.f2i, 1e20).r0 | 0).toBe(0x7fffffff);
    expect(di(SF.f2fix, 1.5, 8).r0 | 0).toBe(384);
    expect(di(SF.f2u, 3e9).r0 >>> 0).toBe(3e9);
    const l = di(SF.f2i64, -1e15);
    expect(BigInt(l.r1 | 0) * 2n ** 32n + BigInt(l.r0)).toBe(-1000000000000000n);
    const l2 = di(SF.f2fix64, 3.75, 30);
    expect(BigInt(l2.r1 | 0) * 2n ** 32n + BigInt(l2.r0)).toBe(BigInt(3.75 * 2 ** 30));
    const toD = (r: { r0: number; r1: number }): number => w2d(r.r0, r.r1);
    expect(toD(call(entry(sdTable, SF.i2f), -7))).toBe(-7);
    expect(toD(call(entry(sdTable, SF.fix2f), 384, 8))).toBe(1.5);
    expect(toD(call(entry(sdTable, SF.u642f), 0xffffffff, 0xffffffff))).toBe(2 ** 64);
    expect(toD(call(entry(sdTable, SF.fix642f), 0, 1, 32))).toBe(1);
    expect(u2f(call(entry(sdTable, SF.f2d), ...d2w(0.1)).r0)).toBe(Math.fround(0.1));
    expect(u2f(call(entry(sdTable, SF.f2d), ...d2w(1e300)).r0)).toBe(Infinity);
  });
});

describe('MicroPython maths on the open ROM', () => {
  /** Run `print(...)` of space separated numbers and parse them (inf / nan included). */
  const nums = (t: TestConsole, expr: string): number[] =>
    t.repl(`print(${expr})`)
      .trim()
      .split(/\s+/)
      .map((x) => (x === 'inf' ? Infinity : x === '-inf' ? -Infinity : x === 'nan' ? NaN : Number(x)));
  const f = Math.fround;
  // MicroPython here has single precision floats: compare with JavaScript rounded to float32.
  const close = (got: number[], want: number[], maxUlp = 1): void => {
    expect(got.length).toBe(want.length);
    want.forEach((w, i) => {
      if (Number.isNaN(w)) expect(got[i]).toBeNaN();
      else if (!Number.isFinite(w) || w === 0) expect(got[i]).toBe(w);
      else expect(ulp(f(got[i]), f(w)), `item ${i}: got ${got[i]}, want ${w}`).toBeLessThanOrEqual(maxUlp);
    });
  };

  it('prints float arithmetic exactly as float32 arithmetic', () => {
    const t = new TestConsole();
    t.boot();
    close(nums(t, '0.1+0.2, 1/3, 2**0.5, 1e10*3.3, 7.0//2, -7.5%2, 1e38*10, -1e38*10'), [f(f(0.1) + f(0.2)), f(1 / 3), f(Math.sqrt(2)), f(f(1e10) * f(3.3)), 3, 0.5, Infinity, -Infinity], 0);
    close(nums(t, '12345*6789.0, 100/7, 1/7*7, 3.0-5.5, 16777216.0+1, 255/256'), [f(12345 * 6789), f(100 / 7), f(f(1 / 7) * 7), -2.5, 16777216, f(255 / 256)], 0);
    close(nums(t, 'int(3.99), int(-3.99), int(2**31-128.0), round(2.5), round(-2.5), round(3.14159, 2)'), [3, -3, 2147483520, 2, -2, 3.14], 0);
  });

  it('prints the maths module results within 1 ulp of the expected values', () => {
    const t = new TestConsole();
    t.boot();
    t.repl('import math');
    close(nums(t, 'math.sqrt(2), math.sqrt(144.0), math.sqrt(1e10), math.sqrt(0.0)'), [Math.SQRT2, 12, 1e5, 0]);
    close(nums(t, 'math.sin(1), math.cos(1), math.tan(1), math.sin(-2.5), math.cos(100.0), math.sin(1000.0)'), [Math.sin(1), Math.cos(1), Math.tan(1), Math.sin(-2.5), Math.cos(100), Math.sin(1000)], 2);
    close(nums(t, 'math.exp(1), math.exp(-3), math.exp(10), math.log(10), math.log(0.001), math.log10(1000.0), math.log2(8.0)'), [Math.E, Math.exp(-3), Math.exp(10), Math.LN10, Math.log(0.001), 3, 3], 2);
    close(nums(t, 'math.atan2(1, -1), math.atan(1), math.asin(0.5), math.acos(0.5), math.pi, math.sinh(1), math.pow(2, 10)'), [Math.atan2(1, -1), Math.atan(1), Math.asin(0.5), Math.acos(0.5), Math.PI, Math.sinh(1), 1024], 2);
    close(nums(t, 'math.floor(-2.5), math.ceil(2.1), math.trunc(-2.9), math.fmod(10, 3), math.copysign(3, -0.0), math.degrees(math.pi), math.radians(180)'), [-3, 3, -2, 1, -3, 180, Math.PI], 1);
    close(nums(t, 'float("inf"), -float("inf"), float("nan")'), [Infinity, -Infinity, NaN]);
    expect(t.repl('print(math.isinf(1e39), math.exp(88.0) > 1e38)')).toBe('True True');
    // MicroPython turns a NaN result of sin/log/sqrt of a number into a ValueError
    expect(t.repl('math.sin(float("inf"))')).toContain('ValueError: math domain error');
    expect(t.repl('math.log(-1)')).toContain('ValueError: math domain error');
  });

  it('formats floats with % and str.format, and handles big integers', () => {
    const t = new TestConsole();
    t.boot();
    expect(t.repl('print("%.3f|%e|%g|%8.2f|%d" % (3.14159265, 12345.6789, 0.0001234, -2.5, 7.9))')).toBe('3.142|1.234568e+04|0.0001234|   -2.50|7');
    expect(t.repl('print("{:.2f} {:>8.3f} {:g}".format(2.675, 1/3, 1e-5))')).toBe('2.67 0.333 1e-05'.replace('0.333', '   0.333'));
    expect(t.repl('print(2**100, 2**64/3 > 6.1e18, float(2**40) == 1099511627776.0, int(1e9))')).toBe('1267650600228229401496703205376 True True 1000000000');
  });
});

describe('boot ROM notices', () => {
  it('the board says it runs the open-source ROM, and that a rejected own ROM was replaced', async () => {
    const { PicoBoard } = await import('./spec');
    const open = new PicoBoard({ ...loadAssets() });
    expect(open.notices()).toEqual(['Boot ROM: this board uses an open-source replacement that is not cycle- or float-accurate to real silicon.']);
    const rejected = new PicoBoard({ ...loadAssets(), bootromRejected: true });
    expect(rejected.notices()).toContain('Your own boot ROM could not be used. The open-source boot ROM is used instead.');
    // an imported ROM (any 16 KiB image here) needs no "open-source" note
    const own = new PicoBoard({ ...loadAssets(), bootromKind: 'b1' });
    expect(own.notices()).toEqual([]);
  });
});
