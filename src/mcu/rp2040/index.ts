// Raspberry Pi Pico (RP2040) emulator, headless: rp2040js running the
// official MicroPython RPI_PICO firmware, behind the BoardEmulator interface
// (src/mcu/board.ts). No DOM, no wall clock: the same project and inputs give
// the same pin events and serial bytes. Measured: about 50 million emulated
// cycles per second of host time on a Ryzen 7 9700X for a CPU-bound Python
// loop (0.4x real time at 125 MHz), a sleeping program is nearly free.
//
// API for the integration:
//   const assets = await loadPicoAssets();        // assets.ts (browser/Electron); Node: read the two files yourself
//   const files = { 'main.py': source, 'lib.py': more };      // the user's files, flat, no folders
//   const pico = createPico({ ...assets, files });             // = new PicoEmulator(...)
//   pico.run(125_000)                                           // 1 ms of emulated time -> SliceResult
//   pico.setInputs({ digital, analog });                        // per io pin, in PICO_IO order (gp0..gp28)
//   pico.sendSerial('usb', bytes) / SliceResult.serial.usb      // REPL and print() (UART0/1: 'uart0', 'uart1')
//   pico.i2c[0].attach(device) / pico.spi[0].setHandler(fn)     // bus devices, same models as the AVR boards
//   pico.reset()                                                 // rebuild the chip from the same flash image
//   pico.warnings()                                              // unsupported features the program used (PIO, _thread)
//   createPicoSpec(assets): BoardSpec                            // for a board registry: create(fsImage?) -> emulator
// Notes for the integration:
// - Pin ids are gp0..gp28 (29 io pins); gp26..gp28 are analog. 3.3 V logic,
//   see PICO_ELECTRICAL. DriveCode 'P' = pull-up; a pull-down input shows as 'Z'.
// - The REPL prints its banner when the USB host side asks: send "\r\n" on
//   'usb' about 15 ms of emulated time after the start (as a terminal would
//   when opened). Output of main.py before that is still delivered.
// - buildLittleFs(files) makes the flash file system; the files are what the
//   Pico "has on it" (MicroPython cannot write to flash here).
// - Not supported (see docs/rp2040-spike.md): PIO, _thread / second core
//   (the board stops with one message), file writes from the program, DMA and
//   watchdog details untested. Bit-banged I2C (scan, zero-length writes,
//   SoftI2C) is decoded on the I2C0/I2C1 pin pairs only (softi2c.ts).
// - Firmware and boot ROM: public/firmware/rp2040/ (see NOTICE.txt there:
//   the boot ROM is an open-source replacement; the desktop app can use the user's own image instead).

import { PicoEmulator, type PicoOptions } from './pico';

export { loadPicoAssets, PICO_ASSET_BASE } from './assets';
export { buildLittleFs, LFS_BLOCK_COUNT, LFS_BLOCK_SIZE, type LittleFsFiles, type LittleFsOptions } from './littlefs';
export {
  adcCode, createPicoSpec, PICO_CLOCK_HZ, PICO_ELECTRICAL, PICO_FLASH_BYTES, PICO_FS_OFFSET, PICO_IO, PICO_SERIAL_PORTS,
  PICO_SERIAL_UART0, PICO_SERIAL_UART1, PICO_SERIAL_USB, PicoEmulator, temperatureCode,
  type PicoAssets, type PicoOptions, type PicoWarning,
} from './pico';
export { isUf2, loadFirmwareInto } from './uf2';

/** A new Pico, reset, running the MicroPython firmware with the given files on its flash. */
export function createPico(options: PicoOptions): PicoEmulator {
  return new PicoEmulator(options);
}
