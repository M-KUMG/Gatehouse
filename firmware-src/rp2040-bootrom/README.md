# Gatehouse open-source RP2040 boot ROM

`public/firmware/rp2040/bootrom-open.bin` (16,384 bytes) is built from this folder. It replaces the real
RP2040 boot ROM in the emulated Pico, because the real one contains Mark Owen's floating-point library
(mufplib), which may be used "solely on a Raspberry Pi RP2040 device" and so cannot ship in Gatehouse.
Licence notes and the doubts that remain: `licenses/pico/SOURCES.txt` and `NOTICE`.

## What is in it

| File | Origin | Licence |
|---|---|---|
| `bootrom_rt0.S`, `bootrom_main.c` | `pico-bootrom-rp2040` commit 00a4a19114195e20fb817bdfbca1165e157eef37 (B1), edited: USB boot code and mufplib references removed, new float tables, longer copyright string, alignment fixes | BSD-3-Clause, see `LICENSE-pico-bootrom.txt` |
| `bit_functions.S`, `bootrom_misc.S`, `program_flash_generic.[ch]`, `bootrom_crc32.h`, `sftable.h`, `bootrom.ld` | the same commit, unchanged | BSD-3-Clause |
| `softfloat.c` | Gatehouse: the `SF` / `SD` function tables (float and double add, subtract, multiply, divide, compare, sqrt, conversions, fixed point, sin, cos, tan, atan2, exp, ln) | MIT |
| libgcc, newlib libm (linked from the toolchain) | `__aeabi_dadd/dmul/ddiv/d2f/f2d/...`, fdlibm `__ieee754_exp/log/atan2/sqrt`, `atan`, `__kernel_sin/cos` | GPL-3.0-or-later with the GCC Runtime Library Exception 3.1; Sun fdlibm notice |

Left out of the original ROM: `mufplib.S`, `mufplib-double.S` (not BSD), and the USB mass-storage / PICOBOOT
boot code (`usb_boot_device.c`, `virtual_disk.c`, `async_task.c`, `usb_device_tiny/`). `reset_usb_boot` (BOOTSEL) just
parks the core. The emulator starts at the flash's boot stage 2 and does not run the ROM's own start-up, so
the ROM is used for its function table: bit helpers, `memcpy`/`memset`, the flash routines MicroPython uses to
write its file system, and the float/double tables.

## How it differs from the real ROM

- `+ - * /` and `sqrt` give the same results as the real ROM (400 random single-precision pairs compared, no
  difference). `sin`, `cos`, `tan` are correct to a few last bits (the real CORDIC code is less exact); `exp`,
  `ln` differ by up to a few units in the last place. Arguments of `sin`/`cos`/`tan` beyond about +-1.6 million
  radians give NaN (the 2.5 KB large-argument reduction does not fit in 16 KiB).
- It takes more emulated cycles: for example `fadd` about 240 cycles against 48, `fdiv` about 730 against 56,
  `sin` about 6,700 against 411 (measured by running both ROMs in rp2040js). The emulator says this on the Pico
  ("not cycle- or float-accurate to real silicon").
- Single-precision `+ - * /` and `sqrt` run in double and are rounded once (exact for these operations).
- Deterministic: integer code only, no clock, no state, no static memory (the linker script forbids `.data`).

## Rebuild

Needs an Arm GNU toolchain with newlib multilib `thumb/v6-m/nofp` (the xPack `arm-none-eabi-gcc` 15.2.1-1.1 was
used: sha256 of its win32-x64 zip `bae6a3d1667697ce750c3b13d6d26d80973ecedc2cc87bf04869e83447fd93ea`) and a
pico-sdk checkout at commit 26653ea81e340cacee55025d110c3e014a252a87 (only its headers are used).

```bash
ARM_GCC=/path/to/xpack-arm-none-eabi-gcc-15.2.1-1.1 PICO_SDK=/path/to/pico-sdk OUT=/tmp/rom ./build.sh
cp /tmp/rom/bootrom-open.bin ../../public/firmware/rp2040/bootrom-open.bin
npx vitest run src/mcu/rp2040
```

The output is deterministic for one toolchain (no timestamps in the image), but a different GCC version gives
different bytes; the test suite (`src/mcu/rp2040/openrom.test.ts`) checks behaviour, not a hash. The image has
about 500 bytes to spare. `build.sh` uses `-std=gnu11` because GCC 15's C23 default makes `static_assert` a keyword
that the pico-sdk headers' macro redefines.
