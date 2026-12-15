// The global simulation transport bar in the grid's top-right corner:
// Start / Pause, Reset, speed and the simulated time. The logic is in
// transportmodel.ts (state derivation, labels) and Simulation (start, pause,
// reset); this file only draws and wires the buttons. Buttons reuse the file
// bar's `file-button` class so a restyle covers both. UI-only state: nothing
// here is saved or recorded in the undo history.

import { currentLanguage, t, uiAttribute } from './i18n';
import './transport.css';
import { attachDrop } from './droplight';
import type { SimClock } from './boardclock';
import type { Simulation } from './simulation';
import { DEFAULT_SPEED, SPEEDS, speedLabel, transportView } from './transportmodel';

const svg = (body: string): string =>
  '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" ' +
  `stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const ICONS = {
  run: svg('<path d="M8 5.5v13l11-6.5z" fill="currentColor"/>'),
  pause: svg('<path d="M8.5 5.5v13M15.5 5.5v13" stroke-width="3"/>'),
  reset: svg('<path d="M4 12a8 8 0 1 0 2.4-5.7"/><path d="M4 4v5h5"/>'),
};

export class TransportBar {
  readonly element = document.createElement('div');
  private readonly toggleButton: HTMLButtonElement;
  private readonly resetButton: HTMLButtonElement;
  private readonly speedSelect = document.createElement('select');
  private readonly timeEl = document.createElement('span');
  private readonly behindEl = document.createElement('span');
  private shown = '';
  /** The icon now in the toggle button (see update). */
  private icon = '';

  constructor(
    parent: HTMLElement,
    private readonly sim: Simulation,
    private readonly clock: SimClock,
    /** After a button changed something: redraw (the next frame calls update()). */
    private readonly changed: () => void,
  ) {
    const el = this.element;
    el.className = 'transport-bar';
    attachDrop(el, '.file-button');
    this.toggleButton = button(() => this.toggle());
    this.resetButton = button(() => this.reset());
    uiAttribute(this.resetButton, 'aria-label', 'Reset');
    this.resetButton.innerHTML = ICONS.reset;
    this.speedSelect.className = 'transport-speed';
    uiAttribute(this.speedSelect, 'title', 'Simulation speed (simulated time per real second; all boards and the circuit together)');
    for (const s of SPEEDS) {
      const o = document.createElement('option');
      o.value = String(s);
      o.textContent = speedLabel(s);
      this.speedSelect.append(o);
    }
    this.speedSelect.value = String(DEFAULT_SPEED);
    this.speedSelect.addEventListener('change', () => {
      this.clock.multiplier = Number(this.speedSelect.value) || DEFAULT_SPEED;
      this.speedSelect.blur(); // give the keyboard back to the grid (Space)
      this.changed();
    });
    this.timeEl.className = 'transport-time';
    this.behindEl.className = 'transport-behind';
    el.append(this.toggleButton, this.resetButton, this.speedSelect, this.timeEl, this.behindEl);
    parent.append(el);
    this.update();
  }

  /** Start or Pause, whichever the button shows (also the Space key on the grid). */
  toggle(): void {
    if (this.sim.transport() === 'running') this.sim.pause();
    else this.sim.start();
    this.clock.wake();
    this.changed();
  }

  reset(): void {
    this.sim.reset();
    this.changed();
  }

  /** Call after every frame. Touches the DOM only when something changed. */
  update(): void {
    const v = transportView({
      state: this.sim.transport(),
      time: this.sim.time,
      speed: this.clock.multiplier,
      achieved: this.clock.speed,
      timeRunning: this.sim.timeRunning,
      hasReactiveParts: this.sim.hasReactiveParts,
      boardCount: this.sim.boardCount,
    });
    const key = currentLanguage() + JSON.stringify(v);
    if (key === this.shown) return;
    this.shown = key;
    // Rewrite the icon only when it really changed. While running this method runs every frame (the
    // time readout changes); replacing the svg under the pointer between press and release made the
    // browser drop the click, so Pause only worked at the button's edge.
    if (this.icon !== v.icon) {
      this.icon = v.icon;
      this.toggleButton.innerHTML = ICONS[v.icon];
    }
    this.toggleButton.title = t(v.toggleTitle);
    this.toggleButton.setAttribute('aria-label', t(v.icon === 'pause' ? 'Pause' : 'Start'));
    this.resetButton.title = t(v.resetTitle);
    this.timeEl.textContent = v.time;
    this.timeEl.title = v.timeTitle;
    this.behindEl.textContent = v.behind ?? '';
    this.behindEl.hidden = v.behind === null;
    this.behindEl.title = v.timeTitle;
  }
}

function button(onClick: () => void): HTMLButtonElement {
  const b = document.createElement('button');
  b.type = 'button';
  b.className = 'file-button';
  b.addEventListener('click', onClick);
  return b;
}
