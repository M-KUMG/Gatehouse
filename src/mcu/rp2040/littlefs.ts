// A minimal LittleFS (v2, disk version 2.1) image writer for a flat set of
// files, the format MicroPython's VfsLfs2 mounts. Pure TypeScript, no
// dependencies. Layout of the image it builds:
//   block 0   root directory (one metadata commit: superblock entry + files);
//             block 1 is its erased partner of the metadata pair
//   block 2.. file data: small files inline in block 0, bigger ones as CTZ
//             skip-lists of data blocks
// It only writes, never reads or modifies an existing image (the emulated
// flash cannot be written by the program anyway). Output is byte-identical
// for identical input. Format notes: littlefs SPEC.md and lfs.c (BSD-3-Clause).

export interface LittleFsOptions {
  /** Erase block size in bytes (MicroPython rp2: 4096). */
  blockSize?: number;
  /** Number of blocks in the file system (rp2 Pico: 352 = 1408 KiB). */
  blockCount?: number;
}

/** File names and contents; strings are stored as UTF-8. */
export type LittleFsFiles = Readonly<Record<string, string | Uint8Array>>;

export const LFS_BLOCK_SIZE = 4096;
/** The Pico's MicroPython file system: 1408 KiB at flash offset 0xA0000. */
export const LFS_BLOCK_COUNT = 352;

const NAME_MAX = 255;
const FILE_MAX = 0x7fffffff;
const ATTR_MAX = 1022;
const DISK_VERSION = 0x00020001;
/** Files up to this size live inside the directory block. */
const INLINE_MAX = 256;
/** The commit's end is rounded up to this (a multiple of any prog size MicroPython uses). */
const COMMIT_ALIGN = 256;

// Tag types (type << 20 | id << 10 | size)
const T_NAME_REG = 0x001;
const T_NAME_SUPERBLOCK = 0x0ff;
const T_INLINESTRUCT = 0x201;
const T_CTZSTRUCT = 0x202;
const T_CREATE = 0x401;
const T_CRC = 0x500;

const tag = (type: number, id: number, size: number): number => ((type << 20) | (id << 10) | size) >>> 0;

/** littlefs' CRC-32 (polynomial 0xedb88320, start 0xffffffff, no final inversion). */
function crc32(crc: number, data: Uint8Array): number {
  for (let i = 0; i < data.length; i++) {
    crc ^= data[i];
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return crc >>> 0;
}

const ctz = (n: number): number => 31 - Math.clz32(n & -n);

/** Bytes of file data block `index` of a CTZ list holds (the first block has no pointers). */
const ctzCapacity = (blockSize: number, index: number): number => (index === 0 ? blockSize : blockSize - 4 * (ctz(index) + 1));

/** Build the file system image: `blockCount * blockSize` bytes, erased space is 0xff. */
export function buildLittleFs(files: LittleFsFiles, options: LittleFsOptions = {}): Uint8Array {
  const blockSize = options.blockSize ?? LFS_BLOCK_SIZE;
  const blockCount = options.blockCount ?? LFS_BLOCK_COUNT;
  if (blockSize < 512 || blockSize % COMMIT_ALIGN !== 0) throw new RangeError(`LittleFS block size ${blockSize} is not supported`);
  if (blockCount < 4) throw new RangeError('LittleFS needs at least 4 blocks');
  const enc = new TextEncoder();
  const entries = Object.keys(files)
    .map((name) => {
      const data = typeof files[name] === 'string' ? enc.encode(files[name] as string) : (files[name] as Uint8Array);
      return { name, nameBytes: enc.encode(name), data };
    })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  for (const e of entries) {
    if (e.name.length === 0 || e.name === '.' || e.name === '..' || e.name.includes('/') || e.name.includes('\0')) {
      throw new Error(`"${e.name}" is not a valid file name (only a flat set of files is supported)`);
    }
    if (e.nameBytes.length > NAME_MAX) throw new Error(`File name "${e.name}" is longer than ${NAME_MAX} bytes`);
    if (e.data.length > FILE_MAX) throw new Error(`File "${e.name}" is too large`);
  }

  const image = new Uint8Array(blockSize * blockCount).fill(0xff);
  const view = new DataView(image.buffer);

  // Data blocks of the big files, after the root pair.
  let nextBlock = 2;
  const attrs: { tag: number; data: Uint8Array }[] = [];
  const superblock = new Uint8Array(24);
  const sbView = new DataView(superblock.buffer);
  [DISK_VERSION, blockSize, blockCount, NAME_MAX, FILE_MAX, ATTR_MAX].forEach((v, i) => sbView.setUint32(i * 4, v, true));
  attrs.push({ tag: tag(T_CREATE, 0, 0), data: new Uint8Array(0) });
  attrs.push({ tag: tag(T_NAME_SUPERBLOCK, 0, 8), data: enc.encode('littlefs') });
  attrs.push({ tag: tag(T_INLINESTRUCT, 0, superblock.length), data: superblock });

  entries.forEach((e, n) => {
    const id = n + 1;
    attrs.push({ tag: tag(T_CREATE, id, 0), data: new Uint8Array(0) });
    attrs.push({ tag: tag(T_NAME_REG, id, e.nameBytes.length), data: e.nameBytes });
    if (e.data.length <= INLINE_MAX) {
      attrs.push({ tag: tag(T_INLINESTRUCT, id, e.data.length), data: e.data });
      return;
    }
    // CTZ skip-list: block k starts with ctz(k)+1 pointers, pointer i to block k - 2^i.
    const blocks: number[] = [];
    let left = e.data.length;
    let pos = 0;
    for (let k = 0; left > 0; k++) {
      if (nextBlock >= blockCount) throw new Error('The files do not fit into the file system');
      const block = nextBlock++;
      blocks.push(block);
      const base = block * blockSize;
      let off = 0;
      if (k > 0) {
        for (let i = 0; i <= ctz(k); i++) {
          view.setUint32(base + off, blocks[k - (1 << i)], true);
          off += 4;
        }
      }
      const take = Math.min(left, ctzCapacity(blockSize, k));
      image.set(e.data.subarray(pos, pos + take), base + off);
      pos += take;
      left -= take;
    }
    const ctzStruct = new Uint8Array(8);
    const sv = new DataView(ctzStruct.buffer);
    sv.setUint32(0, blocks[blocks.length - 1], true);
    sv.setUint32(4, e.data.length, true);
    attrs.push({ tag: tag(T_CTZSTRUCT, id, 8), data: ctzStruct });
  });

  // One metadata commit in block 0: revision, tags xor-chained with the previous tag, CRC tag.
  const out: number[] = [];
  const rev = new Uint8Array(4);
  new DataView(rev.buffer).setUint32(0, 1, true);
  out.push(...rev);
  let crc = crc32(0xffffffff, rev);
  let ptag = 0xffffffff;
  const be = new Uint8Array(4);
  const beView = new DataView(be.buffer);
  for (const a of attrs) {
    beView.setUint32(0, ((a.tag & 0x7fffffff) ^ ptag) >>> 0, false);
    crc = crc32(crc, be);
    crc = crc32(crc, a.data);
    out.push(...be, ...a.data);
    ptag = a.tag & 0x7fffffff;
  }
  const end = Math.min(blockSize, Math.ceil((out.length + 20) / COMMIT_ALIGN) * COMMIT_ALIGN);
  if (out.length + 8 > blockSize) throw new Error('Too many or too large inline files for the directory block');
  // The CRC tag covers the rest of the commit as padding (at most 0x3fe bytes after its own 4 data bytes).
  const crcSize = Math.min(end - (out.length + 4), 0x3fe);
  if (out.length + 4 + crcSize > end) throw new Error('Internal LittleFS commit size error');
  beView.setUint32(0, (tag(T_CRC, 0x3ff, crcSize) ^ ptag) >>> 0, false);
  crc = crc32(crc, be);
  const crcBytes = new Uint8Array(4);
  new DataView(crcBytes.buffer).setUint32(0, crc, true);
  out.push(...be, ...crcBytes);
  image.set(out, 0);
  return image;
}
