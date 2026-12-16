// Builds the hand-test projects in test-projects/*.gth (not part of the app, so the example list stays short).
//   node scripts/make-test-projects.mjs   (bundles this file with esbuild, then runs it)
// Every project is written through the same code the app uses to save, and read back and validated.

import { mkdirSync, writeFileSync } from 'node:fs';
import { projectFromBytes, projectToGth } from '../src/project/diskfile';
import { PROJECT_FORMAT, PROJECT_VERSION, type ProjectFile } from '../src/project/format';
import { footprint, type Junction, type PlacedPart, type Wire, type WireEnd } from '../src/model';
import { pinsOf } from '../src/pins';
import type { PartState } from '../src/parts';

const OUT = new URL('../test-projects/', import.meta.url);

let nextId = 100;
const part = (typeId: string, col: number, row: number, rotation: 0 | 90 | 180 | 270 = 0, state?: PartState, boardId?: string): PlacedPart => ({
  id: nextId++, typeId, col, row, rotation, ...(state ? { state } : {}), ...(boardId ? { boardId } : {}),
});

type Pt = [number, number];
/** A wire end for `route`: a part's pin, or a junction made by `tap`. */
type End = [number, string] | { j: number };

class Builder {
  parts: PlacedPart[] = [];
  wires: Wire[] = [];
  junctions: Junction[] = [];
  files: Record<string, { files: Record<string, string>; folders: string[] }> = {};
  counters: Record<string, number> = {};
  /** Grid points used by drawn wires: bit 1 = a horizontal run passes, bit 2 = vertical, 3 = a turn or an end. */
  private used = new Map<string, number>();
  /** The cell in front of each reserved pin: only a wire that ends at that pin may use it. */
  private fronts = new Map<string, string>();

  /** Keep the cell in front of each of these pins free for the wire that ends there. */
  reserve(partId: number, pinIds: string[]): void {
    const part = this.parts.find((p) => p.id === partId)!;
    for (const pin of pinsOf(part)) if (pinIds.includes(pin.ref.pinId)) this.fronts.set(`${pin.col + pin.dir.col},${pin.row + pin.dir.row}`, `${partId}.${pin.ref.pinId}`);
  }

  /** Add a part; returns its id. */
  add(p: PlacedPart): number {
    this.parts.push(p);
    return p.id;
  }
  board(typeId: 'uno' | 'pico', col: number, row: number, source: Record<string, string>): number {
    this.counters[typeId] = (this.counters[typeId] ?? 0) + 1;
    const boardId = `${typeId}-${this.counters[typeId]}`;
    this.files[boardId] = { files: source, folders: [] };
    return this.add(part(typeId, col, row, 0, undefined, boardId));
  }
  /** "id.pin" to "id.pin", with the waypoints given by hand. */
  wire(from: [number, string], to: [number, string], waypoints: [number, number][] = []): void {
    this.wires.push({
      id: nextId++, from: { partId: from[0], pinId: from[1] }, to: { partId: to[0], pinId: to[1] },
      waypoints: waypoints.map(([col, row]) => ({ col, row })),
    });
  }

  // ------------------------------------------------------------ automatic wiring (orthogonal, never over a pin)

  private pos(e: End): Pt {
    if (Array.isArray(e)) {
      const pin = pinsOf(this.parts.find((p) => p.id === e[0])!).find((q) => q.ref.pinId === e[1]);
      if (!pin) throw new Error(`no pin ${e[0]}.${e[1]}`);
      return [pin.col, pin.row];
    }
    const j = this.junctions.find((x) => x.id === e.j)!;
    return [j.col, j.row];
  }
  private end(e: End): WireEnd {
    return Array.isArray(e) ? { partId: e[0], pinId: e[1] } : { junctionId: e.j };
  }
  private blocked(): Set<string> {
    const set = new Set<string>();
    for (const p of this.parts) {
      const box = footprint(p);
      for (let x = box.col; x <= box.col + box.cols; x++) for (let y = box.row; y <= box.row + box.rows; y++) set.add(`${x},${y}`);
      for (const pin of pinsOf(p)) set.add(`${pin.col},${pin.row}`);
    }
    for (const j of this.junctions) set.add(`${j.col},${j.row}`);
    return set;
  }

  /** Wire `from` to `to`: the shortest path with few turns that touches no other pin, part body or wire run. */
  route(from: End, to: End): void {
    const [sx, sy] = this.pos(from);
    const [gx, gy] = this.pos(to);
    const blocked = this.blocked();
    const mine = new Set((Array.isArray(from) ? [`${from[0]}.${from[1]}`] : []).concat(Array.isArray(to) ? [`${to[0]}.${to[1]}`] : []));
    for (const [cell, owner] of this.fronts) if (!mine.has(owner)) blocked.add(cell);
    const all = [...this.parts.flatMap((p) => pinsOf(p).map((q) => [q.col, q.row])), ...this.junctions.map((j) => [j.col, j.row])];
    const minX = Math.min(sx, gx, ...all.map((a) => a[0])) - 8, maxX = Math.max(sx, gx, ...all.map((a) => a[0])) + 8;
    const minY = Math.min(sy, gy, ...all.map((a) => a[1])) - 8, maxY = Math.max(sy, gy, ...all.map((a) => a[1])) + 8;
    const D: Pt[] = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    const key = (x: number, y: number, d: number): string => `${x},${y},${d}`;
    const cost = new Map<string, number>([[key(sx, sy, 4), 0]]);
    const prev = new Map<string, string>();
    const open: [number, number, number, number][] = [[0, sx, sy, 4]];
    let found = '';
    while (open.length) {
      open.sort((a, b) => a[0] - b[0]);
      const [c, x, y, d] = open.shift()!;
      if (c > (cost.get(key(x, y, d)) ?? Infinity)) continue;
      if (x === gx && y === gy) { found = key(x, y, d); break; }
      for (let nd = 0; nd < 4; nd++) {
        const nx = x + D[nd][0], ny = y + D[nd][1];
        if (nx < minX || nx > maxX || ny < minY || ny > maxY) continue;
        const goal = nx === gx && ny === gy;
        const cell = `${nx},${ny}`;
        if (!goal && blocked.has(cell)) continue;
        const bit = nd < 2 ? 1 : 2;
        const mask = this.used.get(cell) ?? 0;
        if (!goal && (mask & bit || mask === 3)) continue; // no running along another wire
        const nc = c + 1 + (d !== 4 && d !== nd ? 6 : 0) + (mask ? 2 : 0);
        const nk = key(nx, ny, nd);
        if (nc < (cost.get(nk) ?? Infinity)) { cost.set(nk, nc); prev.set(nk, key(x, y, d)); open.push([nc, nx, ny, nd]); }
      }
    }
    if (!found) throw new Error(`no route from ${JSON.stringify(from)} (${sx},${sy}) to ${JSON.stringify(to)} (${gx},${gy}); around start: ${[[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dy]) => `${sx+dx},${sy+dy}=${this.used.get(`${sx+dx},${sy+dy}`) ?? 0}${blocked.has(`${sx+dx},${sy+dy}`) ? "B" : ""}`).join(" ")}; around goal: ${[[1,0],[-1,0],[0,1],[0,-1]].map(([dx,dy]) => `${gx+dx},${gy+dy}=${this.used.get(`${gx+dx},${gy+dy}`) ?? 0}${blocked.has(`${gx+dx},${gy+dy}`) ? "B" : ""}`).join(" ")}`);
    const path: [number, number, number][] = [];
    for (let k: string | undefined = found; k; k = prev.get(k)) { const [x, y, d] = k.split(',').map(Number); path.unshift([x, y, d]); }
    const waypoints: Pt[] = [];
    path.forEach(([x, y, d], i) => {
      const turn = i > 0 && i < path.length - 1 && path[i + 1][2] !== d;
      const bits = i === 0 || i === path.length - 1 || turn ? 3 : d < 2 ? 1 : 2;
      this.used.set(`${x},${y}`, (this.used.get(`${x},${y}`) ?? 0) | bits);
      if (turn) waypoints.push([x, y]);
    });
    this.wires.push({ id: nextId++, from: this.end(from), to: this.end(to), waypoints: waypoints.map(([col, row]) => ({ col, row })) });
  }

  /** A junction one cell outside a pin, wired to it: the way to give one pin more than one wire. */
  tap(partId: number, pinId: string, dist = 1): End {
    const part = this.parts.find((p) => p.id === partId)!;
    const pin = pinsOf(part).find((q) => q.ref.pinId === pinId)!;
    const j: Junction = { id: nextId++, col: pin.col + pin.dir.col * dist, row: pin.row + pin.dir.row * dist };
    this.junctions.push(j);
    this.route([partId, pinId], { j: j.id });
    return { j: j.id };
  }

  file(name: string, camera = { x: -200, y: -200, zoom: 1 }): ProjectFile {
    return {
      format: PROJECT_FORMAT, version: PROJECT_VERSION, name, camera, parts: this.parts, wires: this.wires,
      junctions: this.junctions, files: this.files, boardCounters: this.counters,
    };
  }
}

const projects: { file: string; build: () => ProjectFile }[] = [];
const project = (file: string, build: (b: Builder) => void): void => {
  projects.push({ file, build: () => { const b = new Builder(); build(b); return b.file(file.replace(/^\d+-/, '')); } });
};

// ---------------------------------------------------------------- Pico (MicroPython)

project('01-pico-repl', (b) => {
  const pico = b.board('pico', 0, 0, {}); // no main.py: the board boots to the REPL
  const r = b.add(part('resistor', -5, 4, 0, { value: 330 }));
  const led = b.add(part('led', -9, 1));
  b.wire([pico, 'gp2'], [r, 'b']);
  b.wire([r, 'a'], [led, 'anode']);
  b.wire([led, 'cathode'], [pico, 'gnd2'], [[-8, 9]]);
});

project('02-pico-button-led', (b) => {
  const pico = b.board('pico', 0, 0, {
    'main.py': `# Button on GP14 (pull-up, press = 0) lights the LED on GP2. Prints every change.
from machine import Pin
import time

led = Pin(2, Pin.OUT)
button = Pin(14, Pin.IN, Pin.PULL_UP)
last = button.value()

while True:
    now = button.value()
    led.value(0 if now else 1)
    if now != last:
        print("button", "released" if now else "pressed")
        last = now
    time.sleep_ms(10)
`,
  });
  const r = b.add(part('resistor', -5, 4, 0, { value: 330 }));
  const led = b.add(part('led', -9, 1));
  const btn = b.add(part('button', 13, 14));
  b.wire([pico, 'gp2'], [r, 'b']);
  b.wire([r, 'a'], [led, 'anode']);
  b.wire([led, 'cathode'], [pico, 'gnd2'], [[-8, 9]]);
  b.wire([pico, 'gp14'], [btn, 'a']);
  b.wire([btn, 'b'], [pico, 'gnd4']);
});

project('03-pico-pio-notice', (b) => {
  const pico = b.board('pico', 0, 0, {
    'main.py': `# PIO is not supported yet. Expect ONE message about it and a notice on the board chip;
# the board keeps running and the LED (GP2) keeps blinking.
import rp2
from machine import Pin
import time

@rp2.asm_pio(set_init=rp2.PIO.OUT_LOW)
def blink():
    set(pins, 1) [31]
    set(pins, 0) [31]

sm = rp2.StateMachine(0, blink, freq=2000, set_base=Pin(3))
sm.active(1)

led = Pin(2, Pin.OUT)
while True:
    led.toggle()
    time.sleep_ms(500)
`,
  });
  const r = b.add(part('resistor', -5, 4, 0, { value: 330 }));
  const led = b.add(part('led', -9, 1));
  b.wire([pico, 'gp2'], [r, 'b']);
  b.wire([r, 'a'], [led, 'anode']);
  b.wire([led, 'cathode'], [pico, 'gnd2'], [[-8, 9]]);
});

project('04-pico-thread-stop', (b) => {
  const pico = b.board('pico', 0, 0, {
    'main.py': `# The second core / _thread is not supported. Expect ONE message and the board stops.
import _thread
import time

def worker():
    while True:
        time.sleep_ms(100)

print("starting a thread...")
_thread.start_new_thread(worker, ())
print("this line should not print")
`,
  });
  const r = b.add(part('resistor', -5, 4, 0, { value: 330 }));
  const led = b.add(part('led', -9, 1));
  b.wire([pico, 'gp2'], [r, 'b']);
  b.wire([r, 'a'], [led, 'anode']);
  b.wire([led, 'cathode'], [pico, 'gnd2'], [[-8, 9]]);
});

project('05-pico-adc-pwm', (b) => {
  const pico = b.board('pico', 0, 0, {
    'main.py': `# The potentiometer on ADC0 (GP26) sets the brightness of the LED on GP2 (PWM).
# The pot is read every 10 ms so the brightness follows the knob smoothly; the console is updated
# about 4 times a second, and only when the reading changed.
from machine import ADC, PWM, Pin
import time

pot = ADC(26)
led = PWM(Pin(2))
led.freq(1000)

shown = -1000
tick = 0
while True:
    raw = pot.read_u16()
    led.duty_u16(raw)
    tick += 1
    if tick >= 25:
        tick = 0
        if abs(raw - shown) > 256:
            shown = raw
            print("ADC0:", raw, "duty:", "%.0f%%" % (raw * 100 / 65535))
    time.sleep_ms(10)
`,
  });
  const r = b.add(part('resistor', -5, 4, 0, { value: 330 }));
  const led = b.add(part('led', -9, 1));
  const pot = b.add(part('pot', 13, 12, 180));
  b.wire([pico, 'gp2'], [r, 'b']);
  b.wire([r, 'a'], [led, 'anode']);
  b.wire([led, 'cathode'], [pico, 'gnd2'], [[-8, 9]]);
  b.wire([pico, 'gp26'], [pot, 'w'], [[15, 11]]);
  b.wire([pico, '3v3'], [pot, 'a'], [[16, 6]]);
  b.wire([pico, 'gnd6'], [pot, 'b'], [[12, 14], [12, 12]]);
});

// ---------------------------------------------------------------- Uno and Pico together

project('06-uno-and-pico', (b) => {
  const uno = b.board('uno', 0, 0, {
    'main.ino': `// Uno: pin 13 -> 220 ohm -> LED. Blinks once a second.
void setup() { pinMode(13, OUTPUT); }
void loop() { digitalWrite(13, HIGH); delay(500); digitalWrite(13, LOW); delay(500); }
`,
  });
  const ur = b.add(part('resistor', 4, -5, 90, { value: 220 }));
  const ul = b.add(part('led', 3, -10));
  b.wire([uno, 'd13'], [ur, 'b']);
  b.wire([ur, 'a'], [ul, 'anode']);
  b.wire([ul, 'cathode'], [uno, 'gnd3']);
  const pico = b.board('pico', 30, 0, {
    'main.py': `# Pico: GP2 -> 330 ohm -> LED. Blinks about 3 times a second (faster than the Uno).
from machine import Pin
import time
led = Pin(2, Pin.OUT)
while True:
    led.toggle()
    time.sleep_ms(170)
`,
  });
  const pr = b.add(part('resistor', 25, 4, 0, { value: 330 }));
  const pl = b.add(part('led', 21, 1));
  b.wire([pico, 'gp2'], [pr, 'b']);
  b.wire([pr, 'a'], [pl, 'anode']);
  b.wire([pl, 'cathode'], [pico, 'gnd2'], [[22, 9]]);
});

// ---------------------------------------------------------------- Uno: I2C with the 24Cxx EEPROM

const I2C_SKETCH = `// Writes 0x42 to address 0x10 of the EEPROM, waits for the write cycle (ACK polling), reads it back.
#include <Wire.h>

void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.beginTransmission(0x50); Wire.write(0x10); Wire.write(0x42);
  Serial.print("write status: "); Serial.println(Wire.endTransmission());   // 0 = ACK
  int tries = 0;
  do { Wire.beginTransmission(0x50); tries++; } while (Wire.endTransmission() != 0 && tries < 50);
  Serial.print("write cycle done after "); Serial.print(tries); Serial.println(" poll(s)");
  Wire.beginTransmission(0x50); Wire.write(0x10); Wire.endTransmission(false);
  Wire.requestFrom(0x50, 1);
  Serial.print("read back: 0x"); Serial.println(Wire.read(), HEX);          // expect 0x42
}

void loop() {}
`;

/** Uno with a 24C02 on A4 (SDA) / A5 (SCL); `pullUps` adds the two 4.7 kohm resistors. */
function eepromCircuit(b: Builder, sketch: string, pullUps: boolean, state: PartState = {}): void {
  const uno = b.board('uno', 0, 0, { 'main.ino': sketch });
  const ee = b.add(part('eeprom24', 10, 22, 0, state));
  const r1 = pullUps ? b.add(part('resistor', 23, 17, 90, { value: 4700 })) : 0;
  const r2 = pullUps ? b.add(part('resistor', 26, 17, 90, { value: 4700 })) : 0;
  if (pullUps) {
    // 5 V: VCC and the pull-ups' top ends. I2C: SDA and SCL, each with its pull-up (junction taps: three wires meet).
    const v5 = b.tap(ee, 'vcc');
    b.route(v5, [uno, '5v']);
    const sda = b.tap(ee, 'sda', 2);
    const scl = b.tap(ee, 'scl', 4);
    b.route(sda, [uno, 'a4']);
    b.route(scl, [uno, 'a5']);
    b.route(v5, [r1, 'a']);
    b.route(v5, [r2, 'a']);
    b.route(sda, [r1, 'b']);
    b.route(scl, [r2, 'b']);
  } else {
    b.route([ee, 'vcc'], [uno, '5v']);
    b.route([ee, 'sda'], [uno, 'a4']);
    b.route([ee, 'scl'], [uno, 'a5']);
  }
  // Ground: A0-A2 and GND chained, WP and the chain to the Uno.
  b.route([ee, 'wp'], [uno, 'gnd2']);
  b.route([ee, 'a0'], [uno, 'gnd']);
  b.route([ee, 'a1'], [ee, 'a0']);
  b.route([ee, 'a2'], [ee, 'a1']);
  b.route([ee, 'gnd'], [ee, 'a2']);
}

project('07-uno-i2c-eeprom', (b) => eepromCircuit(b, I2C_SKETCH, true));

project('08-uno-i2c-no-pullups', (b) => eepromCircuit(b, `// Same as 07 but the circuit has NO pull-up resistors: the first Wire call hangs, the board chip
// shows a stuck-bus warning, and so does the EEPROM readout. Add 4.7 kohm from 5V to A4 and to A5 to fix it.
` + I2C_SKETCH, false));

project('09-uno-eeprom-preloaded', (b) => eepromCircuit(b, `// Reads the first 12 bytes of a 24LC256 that came with "Hello, world" stored in it (set in the part's data).
#include <Wire.h>

void setup() {
  Serial.begin(115200);
  Wire.begin();
  Wire.beginTransmission(0x50); Wire.write(0x00); Wire.write(0x00);   // 24LC256 takes a 2-byte address
  Wire.endTransmission(false);
  Wire.requestFrom(0x50, 12);
  Serial.print("contents: ");
  while (Wire.available()) Serial.write(Wire.read());
  Serial.println();
}

void loop() {}
`, true, { value: 256, pattern: 'Zeros', data: '48656C6C6F2C20776F726C64' }));

// ---------------------------------------------------------------- Uno: 74HC595 shift register

const Q = ['qa', 'qb', 'qc', 'qd', 'qe', 'qf', 'qg', 'qh'];

/** Uno -> 74HC595 (SER d2, SRCLK d5, RCLK d4, OE d3) -> 8 LEDs (on the last chip) with 330 ohm resistors. */
function shiftCircuit(b: Builder, sketch: string, chips: 1 | 2): void {
  const uno = b.board('uno', -3, 30, { 'main.ino': sketch });
  // The chips are turned 180 degrees so the control pins face the Uno. The LEDs are on the LAST chip only.
  const sr = [b.add(part('shift595', 8, 16, 180))];
  if (chips === 2) sr.push(b.add(part('shift595', 34, 16, 180)));
  const last = sr[sr.length - 1];
  b.reserve(uno, ['d2', 'd3', 'd4', 'd5']);
  sr.forEach((chip) => b.reserve(chip, Q.concat(['ser', 'srclk', 'rclk', 'oe', 'srclr', 'vcc', 'qhs', 'gnd'])));
  const base = chips === 2 ? 30 : 2;
  const leds = Q.map((_q, i) => [b.add(part('led', base + i * 5, 0)), b.add(part('resistor', base + i * 5 + 1, 6, 90, { value: 330 }))] as [number, number]);
  // Outputs -> resistor -> LED. The left LED is QH (the MSB), the right one QA: a binary number reads left to right.
  [...Q].reverse().forEach((q, i) => {
    const [led, r] = leds[i];
    b.route([r, 'a'], [led, 'anode']);
    if (q !== 'qa') b.route([last, q], [r, 'b']); // QA is on the other side of the chip: later
  });
  // Control lines (junction taps where two chips share one); the serial data first, it has the longest way.
  b.route([sr[0], 'ser'], [uno, 'd2']);
  const shared = (pin: string, boardPin: string, dist: number): void => {
    if (chips === 1) return b.route([sr[0], pin], [uno, boardPin]);
    const t = b.tap(sr[0], pin, dist);
    b.route(t, [uno, boardPin]);
    b.route(t, [sr[1], pin]);
  };
  shared('srclk', 'd5', 3);
  shared('rclk', 'd4', 5);
  shared('oe', 'd3', 7);
  b.route([last, 'qa'], [leds[7][1], 'b']);
  if (chips === 2) b.route([sr[1], 'ser'], [sr[0], 'qhs']);
  // Supply: SRCLR high, VCC on 5 V.
  const v1 = b.tap(sr[0], 'vcc', 9);
  b.route(v1, [uno, '5v']);
  b.route(v1, [sr[0], 'srclr']);
  if (chips === 2) {
    const v2 = b.tap(sr[1], 'vcc', 8);
    b.route(v2, v1);
    b.route(v2, [sr[1], 'srclr']);
  }
  // Ground bus under the LEDs: a junction below each cathode (except the last), chained left to right.
  const bus = leds.slice(0, -1).map(([led]) => b.tap(led, 'cathode'));
  for (let i = 1; i < bus.length; i++) b.route(bus[i - 1], bus[i]);
  b.route(bus[0], [uno, 'gnd3']);
  b.route([leds[7][0], 'cathode'], bus[bus.length - 1]);
  sr.forEach((chip, c) => b.route([chip, 'gnd'], [uno, c === 0 ? 'gnd' : 'gnd2']));
}

project('10-uno-74hc595-leds', (b) => shiftCircuit(b, `// Shows 0xA5 (10100101) on QA..QH for 2 s, then blanks the outputs with OE for 1 s (OE is on pin 3), repeat.
const int SER = 2, SRCLK = 5, RCLK = 4, OE = 3;

void setup() {
  pinMode(SER, OUTPUT); pinMode(SRCLK, OUTPUT); pinMode(RCLK, OUTPUT); pinMode(OE, OUTPUT);
  digitalWrite(OE, LOW);
  digitalWrite(RCLK, LOW);
  shiftOut(SER, SRCLK, MSBFIRST, 0xA5);
  digitalWrite(RCLK, HIGH);
}

void loop() {
  digitalWrite(OE, LOW);  delay(2000);
  digitalWrite(OE, HIGH); delay(1000);   // outputs off ("Outputs off" in the chip readout)
}
`, 1));

project('11-uno-74hc595-chain', (b) => shiftCircuit(b, `// Two chained 74HC595s (QH' of the first feeds SER of the second). Only the SECOND chip has LEDs: a lit
// LED travels left (QA..QH) along them, driven by the high byte of a 16-bit pattern that is shifted through
// BOTH chips. The LEDs are dark for 8 of every 16 steps (the 1 is still in the first chip), then it runs along
// them. If chaining did not work, the LEDs would stay dark or show the wrong byte.
const int SER = 2, SRCLK = 5, RCLK = 4, OE = 3;
unsigned int pattern = 1;

void setup() {
  pinMode(SER, OUTPUT); pinMode(SRCLK, OUTPUT); pinMode(RCLK, OUTPUT); pinMode(OE, OUTPUT);
  digitalWrite(OE, LOW);
}

void loop() {
  digitalWrite(RCLK, LOW);
  shiftOut(SER, SRCLK, MSBFIRST, pattern >> 8);   // ends up in the SECOND chip
  shiftOut(SER, SRCLK, MSBFIRST, pattern & 0xFF); // ends up in the FIRST chip
  digitalWrite(RCLK, HIGH);
  pattern = (pattern << 1) | (pattern >> 15);     // rotate left
  delay(150);
}
`, 2));

// ---------------------------------------------------------------- write

mkdirSync(OUT, { recursive: true });
for (const p of projects) {
  const file = p.build();
  const bytes = projectToGth(file);
  const back = projectFromBytes(`${p.file}.gth`, bytes); // throws on anything the app would refuse
  if (back.file.parts.length !== file.parts.length || back.file.wires.length !== file.wires.length) throw new Error(`${p.file}: round trip changed the project`);
  writeFileSync(new URL(`${p.file}.gth`, OUT), bytes);
  console.log(`${p.file}.gth  ${file.parts.length} parts, ${file.wires.length} wires, ${bytes.length} bytes`);
}
