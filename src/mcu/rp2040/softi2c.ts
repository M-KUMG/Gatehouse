// A bit-banged I2C bus seen from the slave side. MicroPython's rp2 port does
// zero-length transfers (I2C.scan(), writeto(addr, b'')) and machine.SoftI2C
// by toggling the SDA and SCL pins as GPIOs, because the chip's I2C block
// cannot send a zero-length write. Nothing is attached electrically in the
// emulator, so the pin toggles are decoded here and the devices of an I2cBus
// answer: they pull SDA low for the ACK bit and for the 0 bits they send.
//
// The decoder sees what the master drives (low or released); the bus is
// ideal (released = high), like an unwired I2C bus of the AVR boards.
// Clock stretching is not modelled.

import type { I2cBus } from '../avr/i2c';

type State = 'idle' | 'addr' | 'write' | 'read';

export class SoftI2cSlave {
  private sda = true;
  private scl = true;
  private state: State = 'idle';
  /** SCL rising edges seen in the current byte (1..8 data bits, 9 = the ACK bit). */
  private bits = 0;
  private byte = 0;
  private masterAck = false;
  private data = 0;
  private lowNow = false;

  /** `setSdaLow(true)`: a device now pulls SDA low (ACK or a 0 bit it sends). */
  constructor(private readonly bus: I2cBus, private readonly setSdaLow: (low: boolean) => void) {}

  /** The master's pins changed: `sdaLow` / `sclLow` are true while it drives them low. */
  update(sdaLow: boolean, sclLow: boolean): void {
    const scl = !sclLow;
    const sda = !(sdaLow || this.lowNow);
    const prevSda = this.sda;
    const prevScl = this.scl;
    this.sda = sda;
    this.scl = scl;
    if (scl && prevScl && sda !== prevSda) {
      if (!sda) this.start();
      else this.stop();
      return;
    }
    if (scl && !prevScl) this.rising(sda);
    else if (!scl && prevScl) this.falling();
  }

  private start(): void {
    this.bus.start();
    this.state = 'addr';
    this.bits = 0;
    this.byte = 0;
    this.drive(false);
  }

  private stop(): void {
    if (this.state !== 'idle') this.bus.stop();
    this.state = 'idle';
    this.drive(false);
  }

  private rising(sda: boolean): void {
    this.bits++;
    if (this.state === 'addr' || this.state === 'write') {
      if (this.bits <= 8) this.byte = ((this.byte << 1) | (sda ? 1 : 0)) & 0xff;
    } else if (this.state === 'read' && this.bits === 9) {
      this.masterAck = !sda;
    }
  }

  private falling(): void {
    if (this.state === 'addr' || this.state === 'write') {
      if (this.bits === 8) {
        // The byte is complete: answer it in the ACK bit.
        let ack: boolean;
        if (this.state === 'addr') {
          const read = (this.byte & 1) === 1;
          ack = this.bus.connect(this.byte >> 1, read);
          this.state = ack ? (read ? 'read' : 'write') : 'idle';
        } else {
          ack = this.bus.write(this.byte);
          if (!ack) this.state = 'idle';
        }
        this.drive(ack);
      } else if (this.bits === 9) {
        this.bits = 0;
        this.byte = 0;
        // The state may have become 'read' when the address was acknowledged.
        if ((this.state as State) === 'read') this.nextReadByte();
        else this.drive(false);
      }
    } else if (this.state === 'read') {
      if (this.bits < 8) this.drive(((this.data >> (7 - this.bits)) & 1) === 0);
      else if (this.bits === 8) this.drive(false);
      else if (this.bits === 9) {
        this.bits = 0;
        if (this.masterAck) this.nextReadByte();
        else {
          this.state = 'idle';
          this.drive(false);
        }
      }
    }
  }

  private nextReadByte(): void {
    this.data = this.bus.read();
    this.drive((this.data & 0x80) === 0);
  }

  private drive(low: boolean): void {
    if (low === this.lowNow) return;
    this.lowNow = low;
    this.setSdaLow(low);
  }
}
