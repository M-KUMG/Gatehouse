# Hand-test projects

Ready-made `.gth` projects for testing Gatehouse by hand. They are not part of the app (the Examples list stays short).
Open one with **File → Import project…**, or drag it in. They are made by `npm run test-projects`
(`scripts/make-test-projects.ts`), so edit the script, not the files. `npx vitest run src/project/testprojects.test.ts`
checks that each one loads and that no wire touches a pin it should not.

For the Uno ones the sketch is compiled in the app: select the board, press **Run**, then open the **Serial console**.
Checked in the dev app on 2026-12-16 (results below); the LED blinking of the Pico ones and Electron were not checked by eye.

| File | What it tests | What you should see |
|---|---|---|
| `01-pico-repl` | Pico with no `main.py` | Serial console (USB) shows the MicroPython banner. Type `print(6*7)` → `42`. Try `from machine import Pin; Pin(2, Pin.OUT).value(1)` → the LED lights. |
| `02-pico-button-led` | Pico input with pull-up | Hold the push button: LED on and `button pressed` in the console; release: `button released`. |
| `03-pico-pio-notice` | PIO is not supported | One message about PIO, a notice on the board chip, the LED on GP2 keeps blinking. (Seen.) |
| `04-pico-thread-stop` | `_thread` is not supported | One message, the board stops. (Seen.) |
| `05-pico-adc-pwm` | ADC and PWM | Console prints `ADC0: 32776 duty: 50%` (again whenever the reading changes by more than a little); turn the potentiometer and the LED brightness follows it smoothly (the pot is read every 10 ms; the first version read it only 4 times a second and looked like flicker). |
| `06-uno-and-pico` | Two boards in one project | Both run; the Pico LED blinks faster (about 3 Hz) than the Uno LED (1 Hz). Wiring between boards is not supported yet. |
| `07-uno-i2c-eeprom` | I2C with pull-ups, 24C02 | Console: `write status: 0`, `write cycle done after N poll(s)`, `read back: 0x42`. (Seen.) |
| `08-uno-i2c-no-pullups` | Bus with no pull-ups | Console stops after `write status: ` (the first Wire call hangs), the board chip shows a stuck-bus warning, and so does the EEPROM readout. Add 4.7 kΩ from 5 V to A4 and to A5 and it works. (Hang seen.) |
| `09-uno-eeprom-preloaded` | 24LC256, saved contents | Console: `contents: Hello, world`. Select the EEPROM and change Size or "Power-on contents" and Reset. (Seen.) |
| `10-uno-74hc595-leds` | 74HC595 and OE | Left to right the LEDs are QH…QA, so they show `10100101` (0xA5) for 2 s, then go dark for 1 s while OE is high, and repeat. (Seen.) |
| `11-uno-74hc595-chain` | Two chained 74HC595s | Only the second chip has LEDs. They stay dark for half of each 16-step cycle, then one lit LED runs along them to the left. (Seen.) |

The wiring of 07 to 11 was drawn by the script's router; if you move parts around, wires follow the pins.
