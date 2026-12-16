/**
 * Copyright (c) 2020 Raspberry Pi (Trading) Ltd.
 *
 * SPDX-License-Identifier: BSD-3-Clause
 */

#include "program_flash_generic.h"
#include "hardware/structs/clocks.h"
#include "hardware/structs/pll.h"
#include "hardware/structs/rosc.h"
#include "hardware/structs/sio.h"
#include "hardware/structs/ssi.h"
#include "hardware/structs/watchdog.h"
#include "hardware/structs/xip_ctrl.h"
#include "hardware/structs/xosc.h"
#include "hardware/sync.h"
#include "hardware/resets.h"

#include "bootrom_crc32.h"

// From SDF + STA, plus 20% margin each side
// CLK_SYS FREQ ON STARTUP (in MHz)
// +-----------------------
// | min    |  1.8        |
// | typ    |  6.5        |
// | max    |  11.3       |
// +----------------------+
#define ROSC_MHZ_MAX 12

// Gatehouse: never an FPGA (the original reads SYSINFO.PLATFORM through runtime.h)
#define running_on_fpga() 0

// Each attempt takes around 4 ms total with a 6.5 MHz boot clock
#define FLASH_MAX_ATTEMPTS 128

#define BOOT2_SIZE_BYTES 256
#define BOOT2_FLASH_OFFS 0
#define BOOT2_MAGIC 0x12345678
#define BOOT2_BASE (SRAM_END - BOOT2_SIZE_BYTES)


static uint8_t *const boot2_load = (uint8_t *const) BOOT2_BASE;
static ssi_hw_t *const ssi = (ssi_hw_t *) XIP_SSI_BASE;

extern void debug_trampoline();

// 3 cycles per count
static inline void delay(uint32_t count) {
    asm volatile (
    "1: \n\t"
    "sub %0, %0, #1 \n\t"
    "bne 1b"
    : "+r" (count)
    );
}

static void _flash_boot() {
    connect_internal_flash();
    flash_exit_xip();

    // Repeatedly poll flash read with all CPOL CPHA combinations until we
    // get a valid 2nd stage bootloader (checksum pass)
    int attempt;
    for (attempt = 0; attempt < FLASH_MAX_ATTEMPTS; ++attempt) {
        unsigned int cpol_cpha = attempt & 0x3u;
        ssi->ssienr = 0;
        ssi->ctrlr0 = (ssi->ctrlr0
                       & ~(SSI_CTRLR0_SCPH_BITS | SSI_CTRLR0_SCPOL_BITS))
                      | (cpol_cpha << SSI_CTRLR0_SCPH_LSB);
        ssi->ssienr = 1;

        flash_read_data(BOOT2_FLASH_OFFS, boot2_load, BOOT2_SIZE_BYTES);
        uint32_t sum = crc32_small(boot2_load, BOOT2_SIZE_BYTES - 4, 0xffffffff);
        if (sum == *(uint32_t *) (boot2_load + BOOT2_SIZE_BYTES - 4))
            break;
    }

    if (attempt == FLASH_MAX_ATTEMPTS)
        return;

    // Take this opportunity to flush the flash cache, as the debugger may have
    // written fresh code in behind it.
    flash_flush_cache();

    // Enter boot2 (thumb bit set). Exit pointer is passed in lr -- we pass
    // null, boot2 provides default for this case.  
    // Addition performed inside asm because GCC *really* wants to store another constant
    uint32_t boot2_entry = (uintptr_t) boot2_load;
    const uint32_t boot2_exit = 0;
    asm volatile (
    "add %0, #1\n"
    "mov lr, %1\n"
    "bx %0\n"
    : "+r" (boot2_entry) : "l" (boot2_exit) :
    );
    __builtin_unreachable();
}

// Gatehouse: the USB mass-storage / PICOBOOT boot code of the original ROM is not part of
// this ROM (an emulated chip has no USB boot mode, and the space is needed for the soft-float
// code). Entering it ("BOOTSEL", machine.bootloader()) just parks the core.
void __attribute__((noreturn)) reset_usb_boot(uint32_t _usb_activity_gpio_pin_mask, uint32_t _disable_interface_mask) {
    (void) _usb_activity_gpio_pin_mask;
    (void) _disable_interface_mask;
    while (true) __wfi();
}

// The original ROM defines the USB interrupt handler (vector slot 5) elsewhere.
void __attribute__((noreturn)) isr_irq5() {
    while (true) __wfi();
}

int main() {
    const uint32_t rst_mask =
            RESETS_RESET_IO_QSPI_BITS |
            RESETS_RESET_PADS_QSPI_BITS |
            RESETS_RESET_TIMER_BITS;
    reset_block(rst_mask);
    unreset_block(rst_mask);

    // Workaround for behaviour of TXB0108 bidirectional level shifters on
    // FPGA platform (JIRA PRJMU-726), not used on ASIC
    if (running_on_fpga()) {
        *(io_rw_32 *) (IO_QSPI_BASE + 0xc) = 5; // GPIO_FUNC_PROC
        sio_hw->gpio_hi_out = 1u << 1;         // Level high on CS pin
        sio_hw->gpio_hi_oe = 1u << 1;          // Output enable
        sio_hw->gpio_hi_oe = 0;                // Output disable
    }

    // Check CSn strap: delay for pullups to charge trace, then take a majority vote.
    delay(100 * ROSC_MHZ_MAX / 3);
    uint32_t sum = 0;
    for (int i = 0; i < 9; ++i) {
        delay(1 * ROSC_MHZ_MAX / 3);
        sum += (sio_hw->gpio_hi_in >> 1) & 1u;
    }

    if (sum >= 5)
        _flash_boot();

    // No flash boot: nothing else to run (the original ROM would enter its USB boot code here).
    reset_usb_boot(0, 0);
}
