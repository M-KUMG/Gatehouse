// UF2 firmware files (Microsoft UF2 format): 512-byte blocks, each carrying
// up to 476 bytes of payload for a target address. A file that is not UF2 is
// taken as a raw flash image starting at the beginning of the flash.

const UF2_MAGIC0 = 0x0a324655;
const UF2_MAGIC1 = 0x9e5d5157;
const UF2_MAGIC_END = 0x0ab16f30;
const FLAG_NOT_MAIN_FLASH = 0x00000001;

/** The RP2040's flash is mapped here (XIP). */
export const RP2040_FLASH_BASE = 0x10000000;

export function isUf2(bytes: Uint8Array): boolean {
  if (bytes.length < 512 || bytes.length % 512 !== 0) return false;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return v.getUint32(0, true) === UF2_MAGIC0 && v.getUint32(4, true) === UF2_MAGIC1;
}

/**
 * Copy a firmware file into a flash image (index 0 = address 0x10000000).
 * Returns the number of payload bytes written. Throws on a damaged UF2 or a
 * block outside the image.
 */
export function loadFirmwareInto(flash: Uint8Array, firmware: Uint8Array): number {
  if (!isUf2(firmware)) {
    if (firmware.length > flash.length) throw new Error('The firmware does not fit into the flash');
    flash.set(firmware, 0);
    return firmware.length;
  }
  const v = new DataView(firmware.buffer, firmware.byteOffset, firmware.byteLength);
  let written = 0;
  for (let o = 0; o < firmware.length; o += 512) {
    if (v.getUint32(o, true) !== UF2_MAGIC0 || v.getUint32(o + 4, true) !== UF2_MAGIC1 || v.getUint32(o + 508, true) !== UF2_MAGIC_END) {
      throw new Error(`Bad UF2 block at byte ${o}`);
    }
    if (v.getUint32(o + 8, true) & FLAG_NOT_MAIN_FLASH) continue;
    const addr = v.getUint32(o + 12, true);
    const size = v.getUint32(o + 16, true);
    const at = addr - RP2040_FLASH_BASE;
    if (size > 476 || at < 0 || at + size > flash.length) throw new Error(`UF2 block at byte ${o} is outside the flash`);
    flash.set(firmware.subarray(o + 32, o + 32 + size), at);
    written += size;
  }
  return written;
}
