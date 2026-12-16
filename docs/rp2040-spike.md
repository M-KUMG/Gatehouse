# RP2040 + MicroPython feasibility spike (0.4.0, step 1)

Date: 2026-12-15. Scope: can `rp2040js` run MicroPython headless in Node well enough to back a Raspberry Pi Pico board in Gatehouse 0.4.0? Nothing under `src/`, `public/`, `site/` or `docs/PLAN.md` was touched. All code is in `spikes/rp2040/` (scripts in `scripts/`; downloads in `vendor/`, untrusted, never executed; local Python venv in `pyenv/`; generated images in `work/`). Run: `cd spikes/rp2040 && npm install && node scripts/t1-repl.mjs` (and `t3b-main.mjs`, `t4-gpio.mjs`, `t5-periph.mjs`, `dbg*.mjs`). Host: Windows 11, Node 24, Ryzen 7 9700X.

## Inputs

| Item | Value |
|---|---|
| `rp2040js` | 1.4.3, MIT (Uri Shaked / Wokwi), published 2026-11-27, ~monthly releases, repo commit `a4068f7`. No dependencies. |
| MicroPython | `RPI_PICO-20260824-v1.29.0.uf2` (680,960 B, sha256 `e1160e60...eff4e9`) from micropython.org. MicroPython is MIT (LICENSE of tag v1.29.0 checked). The UF2 also bundles other code (pico-sdk, TinyUSB, lwIP etc.); their notices were not reviewed. |
| Not in the npm package | The B1 boot ROM, a UF2 loader, and the demo runner are only in the GitHub repo (`demo/`). I read the boot ROM words out of `demo/bootrom.ts` as text and wrote a 10-line UF2 loader. Gatehouse must vendor the boot ROM (Raspberry Pi pico-bootrom, BSD-3-Clause; check notice) and its own UF2 parser. |
| Public API used | `Simulator` (for its `SimulationClock`), `rp2040.core.executeInstruction()`, `USBCDC`, `mcu.gpio[n].addListener/setInputValue`, `mcu.adc.channelValues`, `mcu.i2c[n].on*`, `mcu.spi[n].onTransmit`, `mcu.uart[n].onByte/feedByte`. `SimulationClock` is not exported, so a custom clock needs deep imports (blocked by package `exports`). |

Peripherals present in 1.4.3: Cortex-M0+ core, SIO (divider, interpolators, spinlocks), 30 GPIO (IO_BANK0/pads, IRQs), 2 UART, 2 I2C, 2 SPI, ADC (5 ch), PWM, 2 PIO (4 SM each), DMA, timer (4 alarms), RTC, watchdog, clocks/PLL/XOSC, USB device controller + CDC helper, GDB server. SSI/flash write is a stub (see below).

## Results

1. **Boot and REPL: works.** USB-CDC enumerates 13.5 ms of emulated time after reset; banner `MicroPython v1.29.0 ... Raspberry Pi Pico with RP2040`; `print(1+1)` returns `2`. About 380k instructions, 54 ms wall for boot + one command.
2. **Getting a user script in:**
   - **LittleFS image with `main.py` in flash: works.** Image = 352 blocks x 4096 B written at flash offset `0xA0000` (same layout as the upstream demo; matches v1.29.0). Built with `littlefs-python` 0.19.2 (`scripts/mkfs.py`, 55 ms, byte-identical on repeat). `main.py` runs automatically about 11 ms after reset, output appears on the CDC serial, `os.listdir()` shows `['main.py']`. This is the best path (script is "on the board" as on real hardware, runs from reset, no paste artefacts).
   - **Paste mode (Ctrl-E, text, Ctrl-D): works.** 1.9 KB script: 87 ms emulated / 72 ms wall. Needs the host to wait for the echo before sending Ctrl-D (I hit a race otherwise). It echoes the whole script into the console and is not persistent.
   - **Writing files from MicroPython does NOT work.** With no filesystem, `open('main.py','w')` raises `OSError ENODEV`; the SSI/flash-program path is a stub, so the board cannot format or save files. Anything the user program writes (logs, `f.write`) will fail. The image must be pre-built, and the host needs a JS LittleFS writer (npm `littlefs` 0.1.0, ISC, wasm, exists but was not tried; Python was only used for the spike).
3. **GPIO events and timing: works.** `gpio[n].addListener((state, old) => ...)` fires on every change, and `clock.nanos` gives an exact timestamp (cycle = nanos / 8 at 125 MHz). `Pin.toggle()` + `time.sleep_ms(1)` produced intervals of 1020 us (about 1 ms plus interpreter overhead). Listener states: 0 Low, 1 High, 2 Input, 3 InputPullUp, 4 InputPullDown, 5 InputBusKeeper, so function-select/direction changes also arrive as events.
   - **Determinism: yes.** Two separate runs gave byte-identical event lists (also for a 399-toggle `sleep_ms(2)` loop). The core and clock do not use wall time. Exception: PIO (below).
   - **Speed:** tight Python loop, about 90 MHz emulated (0.72x real time, 56 M instr/s) in Node on a fast desktop CPU, in a loop of my own with no UI. Idle/sleeping code is almost free (2 emulated seconds in 9 ms wall). On a lower-end laptop a busy Pico program will probably run below real time; `Simulator.execute()` upstream is the same loop plus `setTimeout` batching.
   - **Timing anomaly (unexplained):** `sleep_ms(2)` loops show a stable 2.02 ms period, but about every 55th interval is about 1.03 ms (indexes 41, 96, 151, 262, 317), and the first intervals after start are off (46 us, 2479 us). It also happens without USB attached. Deterministic (identical on both runs) but not root-caused, so exact `sleep` timing is only approximately right.
4. **Peripherals** (all through MicroPython 1.29.0, details in `scripts/t5-periph.mjs`, `dbg*.mjs`):

| Feature | Result |
|---|---|
| `machine.Pin` out/in, `value()`, `toggle()` | Works. Unconnected `Pin.PULL_UP` input read 0, so the host must drive input levels itself (the circuit solver does this anyway). |
| Pin IRQ (`irq(handler, trigger=FALLING)`) | Works: 3 host falling edges gave count 3. |
| `time.sleep_ms/us/sleep`, `ticks_ms/us/diff` | Work (50 ms -> 50, `sleep_us(500)` -> 523 us). See the timing anomaly above. `time.time()` starts at 1609459200 (2021-01-01), fixed, so deterministic. |
| `machine.Timer` | Works (periodic 10 ms: 10 callbacks in 105 ms; one-shot fired once). |
| `machine.PWM` | Works and is cycle-exact: 1 kHz / duty 16384 gave 999.998 us period, 250.0 us high time on the pin events (the pin shows as a toggling GPIO to the host). |
| `machine.ADC` GP26-28 | Works. Host sets `mcu.adc.channelValues[ch]` (12-bit); `read_u16()` of 2048 gave 32776, 4095 gave 65535. |
| ADC temperature (ch 4) | Works: host sets raw 12-bit value for the wanted voltage; with the 25 C voltage MicroPython computed 24.7 C. |
| `machine.I2C` (master) | Partly. Host must implement the device by setting `onStart/onConnect/onWriteByte/onReadByte/onStop` and calling the matching `complete*`. `writeto`, `readfrom`, `readfrom_mem` worked against a fake device at 0x48. **`scan()` hangs forever** and any zero-length write hangs (the callbacks are never invoked). A NACK produced `ETIMEDOUT` (errno 110) instead of the usual `ENODEV`/`EIO`. With no callbacks wired any transfer hangs. |
| `machine.SPI` (master) | Works. `write`, `write_readinto` against `onTransmit` + `completeTransmit(rx)`; the host saw all bytes. No chip-select (it is a GPIO anyway). |
| `machine.UART` | **Broken as shipped.** `UART(0/1, ...)` never returns on v1.29.0 and v1.20.0: the UART TX interrupt is permanently asserted (`uart.js` "TODO implement a proper FIFO for TX"), so the CPU is stuck servicing it. With a one-line host-side override (`uart.checkInterrupts` never raising the TX bit) it works: `write` reached `onByte`, `feedByte` data came back from `read()`. This is a patch to the library's behaviour, not a pure host-side fix. |
| USB serial (REPL/stdout) | Works through `USBCDC` (`sendSerialByte`, `onSerialData`). Slow-path paste of 2 KB was fine. |
| `_thread` / second core | **Not supported.** There is no core 1 and no SIO FIFO. `_thread.start_new_thread` spins on SIO FIFO reads forever and the emulator prints 11 million "Read from invalid SIO address" lines in 300 ms. Needs a guard. |
| PIO (`rp2.StateMachine`, `asm_pio`) | **Not usable for timing.** Programs execute and drive pins, but `RPPIO` runs on `setTimeout(...)` and 1000-step batches (see `pio.js` `run()`), ignores the clock divider and emulated time: 500 pin changes landed at the same emulated timestamp for all tested frequencies. Not deterministic, not tied to cycles. |
| Others seen | `machine.freq()` = 125 MHz, `unique_id()` all zeros, `RTC().datetime()` fixed. About 116 harmless "Read from invalid memory address 0x14000000" warnings at boot (XIP). Not tested: DMA, WDT, `Pin.irq` on both edges, rising edge, `machine.deepsleep`, USB MSC, Wi-Fi (Pico W is a different board), 2nd UART, I2C slave mode, `machine.I2S`. |

5. **Feeding inputs from the circuit solver** (all synchronous calls from the host, between `executeInstruction()` batches):
   - Digital: `mcu.gpio[n].setInputValue(boolean)` (also raises the pin IRQ). Read outputs through `addListener` (driven 0/1 vs input states) or `gpio[n].outputValue / outputEnable`.
   - Analog: `mcu.adc.channelValues[0..4]` = raw 12-bit code (GP26-GP28 = ch 0-2, ch 3 = GP29/VSYS, ch 4 = temperature). Override `mcu.adc.onADCRead(channel)` and call `completeADCRead(value, false)` after the sample time for a hook at conversion time.
   - Buses: I2C/SPI/UART via the callbacks above, so bus devices (sensors, displays) are simulated as host code, not electrically.
   - Time: advance `SimulationClock` only through the core loop; the Pico has no concept of wall time so Gatehouse can step it from its own scheduler like the AVR path.

## Verdict: GO with conditions for a "basic" Pico in 0.4.0

`rp2040js` is a good fit: MIT, maintained (release roughly monthly), no dependencies, deterministic, cycle-timestamped GPIO, runs unmodified MicroPython 1.29.0 and boots with a REPL in under 15 emulated ms. GPIO, interrupts, timers, PWM, ADC, SPI and a main.py-from-LittleFS flow all work.

Conditions, in order of importance:
1. Fix or patch UART (TX interrupt livelock). Without it `machine.UART` freezes the board. A small patch (or upstream PR) is needed; plan for a vendored copy or a wrapper.
2. Fix I2C zero-length transfers (`scan()` hangs) and the NACK errno, or ship I2C as "read/write only, no scan".
3. Mark PIO as unsupported in 0.4.0 (wall-clock driven, no clock divider, not deterministic). Fixing it means driving `RPPIO.step()` from the simulation clock.
4. Block `_thread`/second core with a clear message instead of an emulator hang and log flood.
5. Build LittleFS in JS (npm `littlefs` wasm or own writer), and decide where `main.py` lives in the project file (the user's `.py` on flash at `0xA0000`, 352 x 4096).
6. Check the real-time budget on slow machines (about 90 MHz emulated on a fast desktop in a bare Node loop) and drive it in small batches from the UI loop.
7. Vendor the boot ROM (and its notice) and the MicroPython UF2 (MIT, plus bundled notices) and update `THIRD_PARTY_LICENSES`.

Not a blocker, but document: flash writes from MicroPython fail (no `open(..., 'w')`, no `os.mkdir`, no saved data between runs), `sleep` timing is approximate, the `sleep_ms` anomaly above is unexplained.

## Gaps to document as "not supported" for the Pico in 0.4.0

- `_thread` and the second core (no core 1, no inter-core FIFO).
- PIO / `rp2.StateMachine` (runs, but not time-accurate or deterministic).
- `machine.UART` until patched; `I2C.scan()` and zero-length I2C writes until patched.
- File writes and persistent storage from MicroPython (flash programming is a stub); only the read-only `main.py` we provide.
- Real I2C/SPI/UART electrical behaviour (bus devices are host models; no arbitration, clock stretching, baud-accurate timing).
- DMA, USB host/mass storage/other USB classes, watchdog reset behaviour, RTC set from the host, sleep/dormant modes: untested.
- Pico W (Wi-Fi/Bluetooth) and other RP2040 boards, other MicroPython versions (only v1.29.0 fully tested; v1.20.0 shows the same UART hang).
- RP2350 (Pico 2): not supported by this library.
- Exact timing of `time.sleep_ms` (see anomaly), CPU speed below real time on slow machines.

## What I could not verify

Root cause of the periodic short `sleep_ms` interval and of the PIO burst (the latter is explained by reading `pio.js`, not by a fix); I2C/UART fixes beyond the one-line UART override; JS LittleFS writer; behaviour in a browser/Electron renderer (only Node 24 headless); long-run (minutes) stability; memory use; DMA and any peripheral not listed.
