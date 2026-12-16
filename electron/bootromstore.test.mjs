// Tests for electron/bootromstore.cjs and electron/bootromipc.cjs: the user's own boot ROM
// (size and SHA-256 check, the userData folder, damaged copies) with a fake ipcMain / dialog.

import { beforeEach, describe, expect, it } from 'vitest';
import { createRequire } from 'node:module';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const require = createRequire(import.meta.url);
const S = require('./bootromstore.cjs');
const { CHANNEL, registerBootromIpc } = require('./bootromipc.cjs');

const image = (seed) => Buffer.alloc(S.BOOTROM_BYTES, seed);
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const B1 = image(1);
const B2 = image(2);
const known = [
  { variant: 'b1', sha256: sha(B1) },
  { variant: 'b2', sha256: sha(B2) },
];

let root;
let userData;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-rom-'));
  userData = path.join(root, 'userData');
});
const write = (name, bytes) => {
  const file = path.join(root, name);
  fs.writeFileSync(file, bytes);
  return file;
};
const code = (fn) => {
  try {
    fn();
  } catch (e) {
    return { code: e.code, ...e.params };
  }
  return null;
};

describe('the real hash list', () => {
  it('has one entry per known image, each a sha-256 hex digest', () => {
    expect(S.KNOWN.length).toBeGreaterThanOrEqual(3);
    for (const k of S.KNOWN) expect(k.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(new Set(S.KNOWN.map((k) => k.sha256)).size).toBe(S.KNOWN.length);
    expect(S.KNOWN.map((k) => k.variant).sort()).toContain('b2');
  });
  it('never accepts the open-source ROM that ships with the app', () => {
    const open = fs.readFileSync(new URL('../public/firmware/rp2040/bootrom-open.bin', import.meta.url));
    expect(code(() => S.identify(open))).toEqual({ code: 'unknown', hash: sha(open) });
  });
});

describe('importing', () => {
  it('keeps a good B1 image as <userData>/rp2040/bootrom-b1.bin', () => {
    const r = S.importFile(userData, write('mine.bin', B1), known);
    expect(r).toEqual({ variant: 'b1', sha256: sha(B1) });
    expect(fs.readFileSync(path.join(userData, 'rp2040', 'bootrom-b1.bin'))).toEqual(B1);
    expect(fs.readdirSync(path.join(userData, 'rp2040'))).toEqual(['bootrom-b1.bin']);
  });

  it('a B2 image replaces the B1 one (only one is kept)', () => {
    S.importFile(userData, write('a.bin', B1), known);
    S.importFile(userData, write('b.bin', B2), known);
    expect(fs.readdirSync(path.join(userData, 'rp2040'))).toEqual(['bootrom-b2.bin']);
    expect(S.loadStored(userData, known)).toMatchObject({ variant: 'b2', sha256: sha(B2) });
  });

  it('refuses a wrong size without reading it, and stores nothing', () => {
    expect(code(() => S.importFile(userData, write('s.bin', Buffer.alloc(100)), known))).toEqual({ code: 'size', size: 100 });
    expect(code(() => S.importFile(userData, write('big.bin', Buffer.alloc(16385)), known))).toEqual({ code: 'size', size: 16385 });
    expect(fs.existsSync(userData)).toBe(false);
  });

  it('refuses the right size with an unknown hash', () => {
    const other = image(9);
    expect(code(() => S.importFile(userData, write('o.bin', other), known))).toEqual({ code: 'unknown', hash: sha(other) });
    expect(fs.existsSync(userData)).toBe(false);
  });

  it('says "read" for a missing file or a folder', () => {
    expect(code(() => S.importFile(userData, path.join(root, 'nope.bin'), known))).toEqual({ code: 'read' });
    expect(code(() => S.importFile(userData, root, known))).toEqual({ code: 'read' });
  });
});

describe('loading', () => {
  it('is null when nothing was imported', () => {
    expect(S.loadStored(userData, known)).toBeNull();
  });

  it('returns the bytes, and refuses a copy that was changed or renamed to the other kind', () => {
    S.importFile(userData, write('a.bin', B1), known);
    const stored = S.loadStored(userData, known);
    expect(Buffer.from(stored.bytes)).toEqual(B1);
    const file = path.join(userData, 'rp2040', 'bootrom-b1.bin');
    const changed = Buffer.from(B1);
    changed[100] ^= 1;
    fs.writeFileSync(file, changed);
    expect(code(() => S.loadStored(userData, known))).toEqual({ code: 'damaged' });
    fs.writeFileSync(file, B2); // a B2 image under the B1 name
    expect(code(() => S.loadStored(userData, known))).toEqual({ code: 'damaged' });
    fs.writeFileSync(file, B1.subarray(0, 1000));
    expect(code(() => S.loadStored(userData, known))).toEqual({ code: 'damaged' });
  });

  it('remove goes back to none', () => {
    S.importFile(userData, write('a.bin', B1), known);
    S.removeStored(userData);
    expect(S.loadStored(userData, known)).toBeNull();
    S.removeStored(userData); // again: fine
  });
});

describe('IPC', () => {
  let handlers;
  let picked;
  const appEvent = { senderFrame: { url: 'gatehouse://app/index.html' } };
  const webEvent = { senderFrame: { url: 'https://evil.example/' } };
  beforeEach(() => {
    handlers = {};
    picked = { canceled: true, filePaths: [] };
    registerBootromIpc(
      { handle: (name, fn) => (handlers[name] = fn) },
      { showOpenDialog: async () => picked },
      (url) => url.startsWith('gatehouse://app/'),
      () => null,
      () => userData,
      known,
    );
  });

  it('uses the channel names the preload has written out', () => {
    const preload = fs.readFileSync(new URL('./preload.cjs', import.meta.url), 'utf8');
    for (const name of Object.values(CHANNEL)) expect(preload).toContain(`'${name}'`);
  });

  it('refuses a page that is not the app', async () => {
    for (const name of Object.values(CHANNEL)) expect(await handlers[name](webEvent)).toEqual({ error: { code: 'refused' } });
  });

  it('imports through the dialog, reports the status, hands out the verified bytes, and removes', async () => {
    expect(await handlers[CHANNEL.status](appEvent)).toEqual({ imported: null });
    expect(await handlers[CHANNEL.load](appEvent)).toEqual({ bytes: null });
    expect(await handlers[CHANNEL.import](appEvent)).toEqual({ cancelled: true });
    picked = { canceled: false, filePaths: [write('x.bin', Buffer.alloc(5))] };
    expect(await handlers[CHANNEL.import](appEvent)).toEqual({ error: { code: 'size', size: 5 } });
    picked = { canceled: false, filePaths: [write('mine.bin', B2)] };
    expect(await handlers[CHANNEL.import](appEvent)).toEqual({ imported: 'b2', sha256: sha(B2) });
    expect(await handlers[CHANNEL.status](appEvent)).toEqual({ imported: 'b2', sha256: sha(B2) });
    const loaded = await handlers[CHANNEL.load](appEvent);
    expect(loaded.kind).toBe('b2');
    expect(Buffer.from(loaded.bytes)).toEqual(B2);
    // a damaged copy is reported, never handed out
    fs.writeFileSync(path.join(userData, 'rp2040', 'bootrom-b2.bin'), image(7));
    expect(await handlers[CHANNEL.load](appEvent)).toEqual({ error: { code: 'damaged' } });
    expect(await handlers[CHANNEL.status](appEvent)).toEqual({ imported: null, error: { code: 'damaged' } });
    expect(await handlers[CHANNEL.remove](appEvent)).toEqual({ imported: null });
    expect(await handlers[CHANNEL.load](appEvent)).toEqual({ bytes: null });
  });
});

describe('an ELF file (the pico-bootrom releases) under any name', () => {
  /** A minimal 32-bit little-endian ELF with one PT_LOAD segment holding `image` at address 0, plus a bigger symbol-like tail. */
  const elfOf = (image, paddr = 0) => {
    const head = Buffer.alloc(52 + 32);
    head.set([0x7f, 0x45, 0x4c, 0x46, 1, 1, 1], 0);
    head.writeUInt32LE(52, 28); // phoff
    head.writeUInt16LE(32, 42); // phentsize
    head.writeUInt16LE(1, 44); // phnum
    const ph = 52;
    head.writeUInt32LE(1, ph); // PT_LOAD
    head.writeUInt32LE(84, ph + 4); // offset
    head.writeUInt32LE(paddr, ph + 8);
    head.writeUInt32LE(paddr, ph + 12);
    head.writeUInt32LE(image.length, ph + 16);
    head.writeUInt32LE(image.length, ph + 20);
    return Buffer.concat([head, image, Buffer.alloc(5000, 9)]);
  };

  it('is turned into the flat image and identified by its hash, whatever the file is called', () => {
    const file = path.join(root, 'b2');
    fs.writeFileSync(file, elfOf(B2));
    expect(S.importFile(userData, file, known)).toEqual({ variant: 'b2', sha256: sha(B2) });
    expect(fs.readFileSync(path.join(userData, 'rp2040', 'bootrom-b2.bin')).equals(B2)).toBe(true);
  });

  it('pads a short image to 16384 bytes and rejects segments outside the ROM', () => {
    const short = Buffer.alloc(100, 7);
    const flat = Buffer.alloc(S.BOOTROM_BYTES);
    short.copy(flat);
    expect(S.elfToImage(elfOf(short)).equals(flat)).toBe(true);
    expect(code(() => S.elfToImage(elfOf(short, 16380)))).toMatchObject({ code: 'size' });
  });

  it('an ELF of an unknown ROM is "unknown", not accepted', () => {
    const file = write('other.elf', elfOf(image(5)));
    expect(code(() => S.importFile(userData, file, known))).toMatchObject({ code: 'unknown' });
  });
});
