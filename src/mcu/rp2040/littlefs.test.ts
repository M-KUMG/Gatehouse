import { describe, expect, it } from 'vitest';
import { buildLittleFs, LFS_BLOCK_COUNT, LFS_BLOCK_SIZE } from './littlefs';

describe('buildLittleFs', () => {
  it('makes an image of the whole file system, deterministic, with the littlefs superblock', () => {
    const a = buildLittleFs({ 'main.py': 'print(1)\n' });
    const b = buildLittleFs({ 'main.py': 'print(1)\n' });
    expect(a.length).toBe(LFS_BLOCK_COUNT * LFS_BLOCK_SIZE);
    expect(Buffer.from(a).equals(Buffer.from(b))).toBe(true);
    expect(Buffer.from(a.subarray(0, 4096)).includes('littlefs')).toBe(true);
    // The second block of the root pair stays erased.
    expect(a.subarray(4096, 4096 + 16).every((x) => x === 0xff)).toBe(true);
  });

  it('does not depend on the order of the files, and rejects bad names or too much data', () => {
    const x = buildLittleFs({ 'b.py': '2', 'a.py': '1' });
    const y = buildLittleFs({ 'a.py': '1', 'b.py': '2' });
    expect(Buffer.from(x).equals(Buffer.from(y))).toBe(true);
    expect(() => buildLittleFs({ 'dir/x.py': '' })).toThrow(/valid file name/);
    expect(() => buildLittleFs({ '': '' })).toThrow(/valid file name/);
    expect(() => buildLittleFs({ big: new Uint8Array(9000) }, { blockCount: 4 })).toThrow(/do not fit/);
  });
});
