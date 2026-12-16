import { describe, expect, it } from 'vitest';
import { isUf2, loadFirmwareInto, RP2040_FLASH_BASE } from './uf2';

function block(addr: number, payload: number[], flags = 0): Uint8Array {
  const b = new Uint8Array(512);
  const v = new DataView(b.buffer);
  v.setUint32(0, 0x0a324655, true);
  v.setUint32(4, 0x9e5d5157, true);
  v.setUint32(8, flags, true);
  v.setUint32(12, addr, true);
  v.setUint32(16, payload.length, true);
  b.set(payload, 32);
  v.setUint32(508, 0x0ab16f30, true);
  return b;
}

describe('uf2', () => {
  it('loads blocks at their addresses and skips non-flash blocks', () => {
    const uf2 = new Uint8Array(1024 + 512);
    uf2.set(block(RP2040_FLASH_BASE, [1, 2, 3]), 0);
    uf2.set(block(RP2040_FLASH_BASE + 0x100, [9, 8]), 512);
    uf2.set(block(0x20000000, [7], 1), 1024);
    const flash = new Uint8Array(0x1000);
    expect(isUf2(uf2)).toBe(true);
    expect(loadFirmwareInto(flash, uf2)).toBe(5);
    expect([...flash.subarray(0, 4)]).toEqual([1, 2, 3, 0]);
    expect([...flash.subarray(0x100, 0x102)]).toEqual([9, 8]);
  });

  it('takes a file that is not UF2 as a raw image and rejects damaged or out-of-range blocks', () => {
    const flash = new Uint8Array(16);
    expect(loadFirmwareInto(flash, new Uint8Array([5, 6, 7]))).toBe(3);
    expect([...flash.subarray(0, 3)]).toEqual([5, 6, 7]);
    const bad = block(RP2040_FLASH_BASE, [1]);
    bad[508] = 0;
    expect(() => loadFirmwareInto(flash, bad)).toThrow(/Bad UF2/);
    expect(() => loadFirmwareInto(flash, block(RP2040_FLASH_BASE + 0x1000, [1]))).toThrow(/outside/);
  });
});
