// What a new board starts with, by board type: the Uno and Nano get the
// Blink sketch, the Pico gets a MicroPython main.py that blinks its LED.

import { defaultTree, type BoardTree } from './filetree';

export const PICO_MAIN_PATH = 'main.py';

export const PICO_MAIN = `# Blink: toggles the on-board LED (GP25) twice a second.
#
# Press Run: Gatehouse copies the .py files of this folder onto the Pico and
# starts MicroPython, which runs main.py. The serial console shows the REPL
# (USB serial): print() output appears there, and Ctrl+C stops the program.

from machine import Pin
import time

led = Pin(25, Pin.OUT)

while True:
    led.toggle()
    print("LED", led.value())
    time.sleep_ms(500)
`;

/** The files of a new board of this type. */
export function starterTree(typeId: string): BoardTree {
  return typeId === 'pico' ? { files: { [PICO_MAIN_PATH]: PICO_MAIN }, folders: [] } : defaultTree();
}
