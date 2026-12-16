// Every user-visible string of the bus chip parts and of the stuck-bus note is in every translated interface.
import { afterEach, describe, expect, it } from 'vitest';
import { I2C_STUCK_NOTE } from './boardstatus';
import { getPart } from './parts';
import { EEPROM_PATTERNS } from './sim/busdevices';
import { LANGUAGES, setLanguage, t } from './i18n';
import { eepromReadout, shiftReadout, stuckBusText } from './buschipparts';

const STRINGS = [
  getPart('eeprom24')!.name, getPart('shift595')!.name, 'Memory & bus chips', 'Size', 'Power-on contents', ...EEPROM_PATTERNS,
  'no supply', 'writing, not answering', "SDA and SCL are not on a board's I2C pins", 'ready',
  'The I2C bus is stuck: SDA or SCL does not read high. Add pull-up resistors (about 4.7 kΩ) from both lines to the supply.',
  I2C_STUCK_NOTE, 'Outputs off (OE high or no supply)', 'Choose one of the listed sizes.',
  'Contents must be hex digits, two per byte.', 'Contents are larger than the chip.',
  'Address 0x{address} · {size} bytes · {state}', 'Pointer 0x{pointer} · written {writes} · read {reads}',
  'VCC at {volts}, the 74HC595 is rated for {max} V.', 'An output carries {amps}, rated {max}.',
];

describe('bus chip strings are translated', () => {
  afterEach(() => setLanguage('en'));
  for (const { id } of LANGUAGES.filter(({ id }) => id !== 'en')) {
    it(`in ${id}`, () => {
      setLanguage(id);
      for (const s of STRINGS) expect(t(s), s).not.toBe(s);
      // Placeholders survive.
      expect(t('Address 0x{address} · {size} bytes · {state}', { address: '50', size: 256, state: 'x' })).toMatch(/50.*256.*x/);
      expect(stuckBusText()).not.toMatch(/\{/);
      expect(eepromReadout({ voltage: 0, current: 0, power: 0, pins: {}, volts: { 'ee.powered': 1, 'ee.master': 1 } }).join(' ')).not.toMatch(/\{/);
      expect(shiftReadout({ voltage: 0, current: 0, power: 0, pins: {}, volts: {} }).join(' ')).not.toMatch(/\{/);
    });
  }
});
