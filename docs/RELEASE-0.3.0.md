## Gatehouse 0.3.0

Use Gatehouse in nine languages, and pick from 452 real part numbers across 27 component editors, now including transistors.

[Web app](https://gatehouse-sim.duckdns.org/app/) · [Main site and downloads](https://gatehouse-sim.duckdns.org/downloads/)

### New in 0.3.0

- **Nine interface languages.** English, Polish, Russian, French, German, Spanish, Simplified Chinese, Japanese and Korean. Switch from the language button in the app or on the main site and downloads pages. The choice is shared between them and applies without reloading your project. Compiler messages and manufacturer descriptions keep their original text.
- **Library grown to 452 presets.** Up from 130 in 0.2.4. Every one is a real part number with ratings checked against its datasheet. New parts include many more resistors, potentiometers, capacitors, electrolytics, inductors, thermistors, photoresistors, diodes, Schottkys, Zeners, bridge rectifiers, relays, motors, lamps, switches and transformers.
- **Transistor library.** 80 presets across the six transistor editors: NPN and PNP bipolar transistors, N- and P-channel MOSFETs, and N-channel IGBTs, plus one generic P-channel IGBT reference. Real P-channel IGBTs are essentially not sold, so that editor keeps a generic entry.
- **The transistor drawing follows the part.** The part number you choose is printed on the transistor (TO-92, TO-220 and TO-247 packages).
- **Pin order follows the part.** Parts wired E-B-C (such as 2N3904, 2N3906, 2N4401, 2N4403, PN2222A, 2N5550 and 2N5401) flip to the right leg order when you pick them, as one undo step.

### Improved

- The part bar resizes smoothly when you change a part number: the buttons glide, a very long name is clipped, and the edge next to the part stays put.
- The File, Windows, Graphics and Language menus now unroll together with their bar.

### Good to know

- Download `Gatehouse-Setup-0.3.0.exe` for Windows or `Gatehouse-0.3.0-linux-x64.tar.gz` for Linux. The Windows installer is unsigned, so Windows SmartScreen may show a warning.
- Transistor presets use the existing approximate DC models: bipolar gain and saturation current are fitted near 2 mA, MOSFETs are fitted to on-resistance at one gate voltage, and IGBTs to forward voltage at 15 V gate drive. They do not model switching speed. IGBT presets cover the transistor only; add a separate diode when the datasheet part has a co-packed one.
- Some parts in the library are old or no longer recommended for new designs by their makers. They are included because they are real parts that students meet.
- Existing projects keep their original component settings and drawings.

### SHA-256

- `Gatehouse-Setup-0.3.0.exe` — `3f25fcd4b386c9a7ceb326a3ba7c1aa5d9044fbeddad29f3a3fd5b867710527a`
- `Gatehouse-0.3.0-linux-x64.tar.gz` — `5aba3b3d215879e9827c3070c38061972c56e10b77db1ff713a9d901cf1aa74e`

### Licences and source

Gatehouse is MIT licensed. Matching GPL and LGPL source and build recipes for the bundled AVR toolchain are available in [Toolchain sources v1](https://github.com/M-KUMG/Gatehouse/releases/tag/toolchain-sources-v1).
