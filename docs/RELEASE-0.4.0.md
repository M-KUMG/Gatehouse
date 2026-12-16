## Gatehouse 0.4.0

Real buses and a second board: electrical I2C and SPI on the Uno and Nano, an I2C EEPROM and a 74HC595 to talk to, and the Pico board running MicroPython.

[Web app](https://gatehouse-sim.duckdns.org/app/) · [Main site and downloads](https://gatehouse-sim.duckdns.org/downloads/)

### New in 0.4.0

- **Electrical I2C and SPI on Uno and Nano.** Pull-ups matter now: without them the bus hangs, as on a real breadboard.
- **Two new parts.** The I2C EEPROM (24C02 up to 24LC256, with power-on contents you choose) and the 74HC595 shift register, which you can chain.
- **Pico board running MicroPython.** Pick the Pico, write Python, and use the REPL and the ADC, PWM and GPIO. An Uno and a Pico can sit in the same project.
- **Open-source boot ROM for the Pico.** Nothing to download, and it works offline. The desktop app can also import your own boot ROM (`.elf` or `.bin`, any file name).
- **Easier to find.** The site now has a sitemap and a link preview.

### Fixed

- PWM LEDs no longer flicker while you edit the circuit, for example while turning a potentiometer.

### Good to know

- The Pico does not run PIO programs or the second core yet, and the new bus parts do not connect to Pico pins yet.
- Floating-point maths on the open boot ROM costs more emulated cycles than on real hardware, so float-heavy scripts run slower. The open ROM is not cycle-accurate.
- The Windows installer is unsigned, so Windows SmartScreen may show a warning.
- Hand-test projects for the new features are in `test-projects/` in the repository.

**Something big is coming soon.** Gatehouse Oxide, an experimental low-level build of Gatehouse, is on its way.

### SHA-256

- `Gatehouse-Setup-0.4.0.exe` — `1b0b881ede0c0b907c79860d47bba952b5be82ebaab3f65393913200f34b6dba`
- `Gatehouse-0.4.0-linux-x64.tar.gz` — `86a261398285eba227b7993810c8a791696238904af3cca7427fb191a372cfb0`

### Licences and source

Gatehouse is MIT licensed. Matching GPL and LGPL source and build recipes for the bundled AVR toolchain are available in [Toolchain sources v1](https://github.com/M-KUMG/Gatehouse/releases/tag/toolchain-sources-v1). The Pico boot ROM is built from BSD-3-Clause code; see `licenses/pico/`.
