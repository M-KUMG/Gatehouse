## Gatehouse 0.4.1

A bug-fix release: pins that change mode now read the right level at once, gate rings oscillate properly, and a Pico without Python files starts at the REPL.

[Web app](https://gatehouse-sim.duckdns.org/app/) · [Main site and downloads](https://gatehouse-sim.duckdns.org/downloads/)

### Fixed

- **Pins that change mode read right at once.** A pin set to `INPUT_PULLUP` (Uno, Nano) or `Pin.PULL_UP` (Pico) could read low for up to 1 ms after it was set, and so could a pin that had just switched from output to input. On the Pico test project with a button, that lit the LED and printed "button released" at start-up without any press.
- **I2C starts sooner.** The first I2C transfer after `Wire.begin()` no longer waits for the next 1 ms step before it sees the bus lines. A bus without pull-ups still hangs, as it should.
- **Gate rings with a delay oscillate.** A ring of NOT gates with an RC delay in it used to chatter at the logic threshold instead of oscillating. It now oscillates at a rate set by the RC, whatever the step size.
- **A Pico with no Python files starts at the REPL** instead of refusing to run, so you can type MicroPython into the serial console straight away.
- PWM LEDs stay steady while you edit the circuit (this was in 0.4.0; checked again by hand).

### Good to know

- A pin that switches from output to input in the middle of a 1 ms step now reads its new level at once (for example `pinMode` changes in bit-banged buses). The level is approximate when that pin is wired to another output pin.
- The Pico does not run PIO programs or the second core yet, and the new bus parts do not connect to Pico pins yet.
- Floating-point maths on the open boot ROM costs more emulated cycles than on real hardware, so float-heavy scripts run slower.
- The Windows installer is unsigned, so Windows SmartScreen may show a warning.

### SHA-256

- `Gatehouse-Setup-0.4.1.exe` — `0526b87c5c05211509188c7fec0dad354f7ad2b76323217edc6fa154004c38f8`
- `Gatehouse-0.4.1-linux-x64.tar.gz` — `88abebf05b38faf378ce7118585726f58f6cf214eda8ef3ec68b1a919ee828ee`

### Licences and source

Gatehouse is MIT licensed. Matching GPL and LGPL source and build recipes for the bundled AVR toolchain are available in [Toolchain sources v1](https://github.com/M-KUMG/Gatehouse/releases/tag/toolchain-sources-v1). The Pico boot ROM is built from BSD-3-Clause code; see `licenses/pico/`.
