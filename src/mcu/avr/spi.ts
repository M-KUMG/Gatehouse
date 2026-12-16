// SPI as plain logic: one handler sees each byte the ATmega328P's SPI
// master shifts out (MOSI) and returns the byte shifted in (MISO).
//
// Pins (uno.ts): SCK (d13) and MOSI (d11) are driven by the peripheral and
// MISO (d12) is an input while SPI master is on; SS (d10) is a port pin.
// Chip selects are not modelled: a handler that serves several devices has to
// decide by itself who is selected (a device part knows its own select pin).
// MISO data comes from the handler, not from the circuit. SPI slave mode is
// not supported.

/** One SPI byte exchange: the byte sent on MOSI in, the byte read on MISO out. */
export type SpiHandler = (txByte: number) => number;

/**
 * With nothing attached, MISO is not driven. We read it as 0xFF (the line
 * floating high, as most breakouts with a pull-up or an idle-high MISO do),
 * not as an echo of MOSI.
 */
export const SPI_NO_DEVICE: SpiHandler = () => 0xff;

/** The SPI port of a chip: set a handler to attach a device model. */
export class SpiPort {
  private handler: SpiHandler = SPI_NO_DEVICE;

  /** Attach a handler; null (or nothing) goes back to the floating-MISO default. */
  setHandler(handler: SpiHandler | null = null): void {
    this.handler = handler ?? SPI_NO_DEVICE;
  }

  /** One byte exchange (called by the chip). */
  transfer(txByte: number): number {
    return this.handler(txByte & 0xff) & 0xff;
  }
}
