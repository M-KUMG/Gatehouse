#!/usr/bin/env bash
# Builds bootrom-open.bin (16384 bytes) from this folder.
#   ARM_GCC  folder with arm-none-eabi-gcc (xPack/Arm GNU toolchain, newlib multilib thumb/v6-m/nofp)
#   PICO_SDK a pico-sdk checkout at 26653ea81e340cacee55025d110c3e014a252a87 (headers only are used)
#   OUT      output folder (default ./out)
# See README.md.
set -euo pipefail
here="$(cd "$(dirname "$0")" && pwd)"
: "${ARM_GCC:?set ARM_GCC to the toolchain root}"
: "${PICO_SDK:?set PICO_SDK to the pico-sdk checkout}"
OUT="${OUT:-$here/out}"
mkdir -p "$OUT"
export PATH="$ARM_GCC/bin:$PATH"
CC=arm-none-eabi-gcc
inc=()
for d in "$PICO_SDK"/src/rp2040/hardware_regs/include "$PICO_SDK"/src/rp2040/hardware_structs/include \
         "$PICO_SDK"/src/rp2_common/{hardware_base,hardware_resets,hardware_sync,pico_platform}/include \
         "$PICO_SDK"/src/common/pico_base/include "$PICO_SDK"/src/boards/include; do inc+=(-I"$d"); done
# pico_base needs a generated pico/version.h and pico/config_autogen.h
mkdir -p "$OUT/gen/pico"
cat > "$OUT/gen/pico/version.h" <<'H'
#define PICO_SDK_VERSION_MAJOR 1
#define PICO_SDK_VERSION_MINOR 0
#define PICO_SDK_VERSION_REVISION 0
#define PICO_SDK_VERSION_STRING "1.0.0"
H
cat > "$OUT/gen/pico/config_autogen.h" <<'H'
#define PICO_BARE_METAL 1
H
flags=(-std=gnu11 -mcpu=cortex-m0plus -mthumb -Os -g0 -ffunction-sections -fdata-sections -fno-jump-tables
       -ffreestanding -nostdlib -nodefaultlibs -Wall -Wextra -DNDEBUG -DPICO_BARE_METAL=1
       -DUSE_16BIT_ROM_FUNCS -DGENERAL_SIZE_HACKS -DBOOTROM_ONLY_SIZE_HACKS -DCOMPRESS_TEXT
       -DUSE_HW_DIV -DUSE_POPCOUNT32 -DUSE_CLZ32 -DUSE_CTZ32 -DUSE_REVERSE32 -DUSE_BOOTROM_GPIO
       -I"$here" -I"$OUT/gen" "${inc[@]}")
objs=()
for f in bootrom_rt0.S bit_functions.S bootrom_misc.S bootrom_main.c program_flash_generic.c softfloat.c; do
  o="$OUT/${f%.*}.o"; $CC "${flags[@]}" -c "$here/$f" -o "$o"; objs+=("$o")
done
$CC -mcpu=cortex-m0plus -mthumb -Os -nostdlib -nostartfiles -Wl,--build-id=none -Wl,--gc-sections \
    -Wl,--undefined=isr_irq5 -Wl,--script="$here/bootrom.ld" -Wl,-Map="$OUT/bootrom-open.map" \
    "${objs[@]}" -lm -lgcc -o "$OUT/bootrom-open.elf"
arm-none-eabi-objcopy -O binary "$OUT/bootrom-open.elf" "$OUT/bootrom-open.bin"
arm-none-eabi-size "$OUT/bootrom-open.elf"
ls -l "$OUT/bootrom-open.bin"
