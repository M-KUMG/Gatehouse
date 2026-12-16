'use strict';
// The user's own RP2040 boot ROM for the Pico board (desktop app only).
//
// Gatehouse ships an open-source replacement boot ROM (public/firmware/rp2040/bootrom-open.bin).
// A user who owns the real ROM image (bootrom-b1.bin or bootrom-b2.bin, 16384 bytes) can import
// it: it is checked here (exact size, SHA-256 against the known images) and copied into the app's
// persistent per-user data folder, which updates and re-installs do not overwrite:
//
//   <userData>/rp2040/bootrom-b1.bin   or   <userData>/rp2040/bootrom-b2.bin   (one of them)
//
// (<userData> is Electron's app.getPath('userData'): on Windows %APPDATA%\Gatehouse. A future
// Rust version of the app reads the same two file names in the same folder; see docs/PLAN.md.)
// The file name tells which ROM it is; the hash is checked again every time the file is loaded,
// so a damaged or edited file is never used. Nothing here reads the clock or the network.
// Failures are RomError(code, params) so the page can show them in its own language.

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const BOOTROM_BYTES = 16384;
const SUBDIR = 'rp2040';
const MAX_ELF_BYTES = 8 * 1024 * 1024;
const FILE = { b1: 'bootrom-b1.bin', b2: 'bootrom-b2.bin' };

// SHA-256 of the images this accepts. b1 / b2: the .elf of the GitHub releases b1 and b2 of
// raspberrypi/pico-bootrom-rp2040 turned into a flat 16384-byte binary with objcopy (what a dump
// of the chip's ROM contains has NOT been compared with silicon). b1 (rp2040js): the image of
// rp2040js' demo/bootrom.ts, which Gatehouse 0.4.0 used before it moved to the open ROM.
const KNOWN = [
  { variant: 'b1', sha256: '8e933262ab2faa7b332f7cc5f9feaf50a8c36092977f95f9871344f6366c2a76', source: 'pico-bootrom-rp2040 release b1' },
  { variant: 'b1', sha256: '90b31e108faedfa6bbcfcc33ba05dac61e645108cfbbdc385f8dafc71fde44ae', source: 'rp2040js demo bootrom (B1)' },
  { variant: 'b2', sha256: '9c19b46f068c21f90d200c514faad4a0d5cecfc978f155b8c9d25cb6bc2efd81', source: 'pico-bootrom-rp2040 release b2' },
];

class RomError extends Error {
  /** @param code 'size' | 'unknown' | 'read' | 'write' | 'damaged'   @param params values for the page's message */
  constructor(code, params = {}) {
    super(code);
    this.name = 'RomError';
    this.code = code;
    this.params = params;
  }
}

const isElf = (b) => b.length >= 52 && b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46;

/**
 * The flat ROM image inside an ELF file (what the pico-bootrom releases are): the loadable segments
 * copied to their addresses, as `objcopy -O binary` does. Throws RomError('size') when it is not a
 * 32-bit little-endian ELF that fits the 16 KiB ROM (the ROM sits at address 0).
 */
function elfToImage(b) {
  const bad = () => new RomError('size', { size: b.length });
  if (b[4] !== 1 || b[5] !== 1) throw bad(); // ELFCLASS32, little endian
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const phoff = dv.getUint32(28, true);
  const phentsize = dv.getUint16(42, true);
  const phnum = dv.getUint16(44, true);
  const out = Buffer.alloc(BOOTROM_BYTES);
  let any = false;
  for (let i = 0; i < phnum; i++) {
    const at = phoff + i * phentsize;
    if (at + 32 > b.length) throw bad();
    if (dv.getUint32(at, true) !== 1) continue; // PT_LOAD
    const offset = dv.getUint32(at + 4, true);
    const paddr = dv.getUint32(at + 12, true);
    const filesz = dv.getUint32(at + 16, true);
    if (filesz === 0) continue;
    if (paddr + filesz > BOOTROM_BYTES || offset + filesz > b.length) throw bad();
    b.copy(out, paddr, offset, offset + filesz);
    any = true;
  }
  if (!any) throw bad();
  return out;
}

const sha256Hex = (bytes) => crypto.createHash('sha256').update(bytes).digest('hex');

/** { variant, sha256 } of a known ROM image, else throws RomError. */
function identify(bytes, known = KNOWN) {
  if (bytes.length !== BOOTROM_BYTES) throw new RomError('size', { size: bytes.length });
  const sha256 = sha256Hex(bytes);
  const hit = known.find((k) => k.sha256 === sha256);
  if (!hit) throw new RomError('unknown', { hash: sha256 });
  return { variant: hit.variant, sha256 };
}

const romDir = (userData) => path.join(userData, SUBDIR);

/** Read a file the user picked: exact size first (so a huge file is never read), then the hash. */
function readCandidate(file, known) {
  let stat;
  try {
    stat = fs.statSync(file);
  } catch {
    throw new RomError('read');
  }
  if (!stat.isFile()) throw new RomError('read');
  if (stat.size !== BOOTROM_BYTES && stat.size > MAX_ELF_BYTES) throw new RomError('size', { size: stat.size });
  let bytes;
  try {
    bytes = fs.readFileSync(file);
  } catch {
    throw new RomError('read');
  }
  // Any file name works: the release .elf is turned into the flat image, then the hash tells which ROM it is.
  if (isElf(bytes)) bytes = elfToImage(bytes);
  return { bytes, ...identify(bytes, known) };
}

/** Check `file`, then keep a copy as <userData>/rp2040/bootrom-b1.bin or -b2.bin (the other one is removed). -> { variant, sha256 } */
function importFile(userData, file, known = KNOWN) {
  const { bytes, variant, sha256 } = readCandidate(file, known);
  const dir = romDir(userData);
  const target = path.join(dir, FILE[variant]);
  const temp = `${target}.tmp`;
  try {
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(temp, bytes);
    fs.renameSync(temp, target);
    const other = path.join(dir, FILE[variant === 'b1' ? 'b2' : 'b1']);
    fs.rmSync(other, { force: true });
  } catch {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      /* nothing to clean */
    }
    throw new RomError('write');
  }
  return { variant, sha256 };
}

/**
 * The stored ROM, verified now: null when none is stored, { bytes, variant, sha256 } when it is
 * intact, throws RomError('damaged') when a stored file has the wrong size, hash or kind.
 */
function loadStored(userData, known = KNOWN) {
  const dir = romDir(userData);
  for (const variant of ['b1', 'b2']) {
    const file = path.join(dir, FILE[variant]);
    if (!fs.existsSync(file)) continue;
    let bytes;
    try {
      bytes = fs.readFileSync(file);
    } catch {
      throw new RomError('damaged');
    }
    try {
      const found = identify(bytes, known);
      if (found.variant !== variant) throw new RomError('damaged');
      return { bytes: new Uint8Array(bytes), ...found };
    } catch {
      throw new RomError('damaged');
    }
  }
  return null;
}

/** Remove the stored ROM (the open-source ROM is used again). */
function removeStored(userData) {
  const dir = romDir(userData);
  for (const variant of ['b1', 'b2']) {
    try {
      fs.rmSync(path.join(dir, FILE[variant]), { force: true });
    } catch {
      throw new RomError('write');
    }
  }
}

module.exports = { elfToImage, BOOTROM_BYTES, SUBDIR, FILE, KNOWN, RomError, sha256Hex, identify, importFile, loadStored, removeStored, romDir };
