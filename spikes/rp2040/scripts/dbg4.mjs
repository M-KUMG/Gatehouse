import { createBoard } from './lib.mjs';
function fresh() { const b = createBoard(); b.run(5e9, () => b.connected); b.send('\r\n'); b.run(150e6, () => b.text().includes('>>>')); return b; }
function line(b, s, ms = 100) { b.clear(); b.send(s + '\r'); const ok = b.run(ms * 1e6, () => /\r\n>>> $/.test(b.text())); const t = b.text().replace(s + '\r\n', '').replace(/\r\n>>> $/, ''); if (!ok) { b.send('\x03'); b.run(50e6); b.send('\r'); b.run(20e6); } return (ok ? '' : '[HANG] ') + t.replace(/\r\n/g, ' | ').slice(0, 300); }
{
  const b = fresh();
  console.log('--- I2C');
  console.log(line(b, 'from machine import I2C, Pin'));
  console.log(line(b, 'i2c = I2C(0, sda=Pin(0), scl=Pin(1), freq=400000)'));
  const i2c = b.mcu.i2c[0]; const wr = []; let rd = 0;
  i2c.onStart = () => i2c.completeStart();
  i2c.onConnect = (a, m) => i2c.completeConnect(a === 0x48);
  i2c.onWriteByte = (v) => { wr.push(v); i2c.completeWrite(true); };
  i2c.onReadByte = () => i2c.completeRead(0xa0 + rd++);
  i2c.onStop = () => i2c.completeStop();
  console.log('scan:', line(b, 'print(i2c.scan())', 3000));
  console.log('writeto:', line(b, "print(i2c.writeto(0x48, b'\\x01\\x02'))"));
  console.log('readfrom:', line(b, 'print(list(i2c.readfrom(0x48, 3)))'));
  console.log('readfrom_mem:', line(b, 'print(list(i2c.readfrom_mem(0x48, 0x10, 2)))'));
  console.log('nack addr:', line(b, "i2c.writeto(0x50, b'x')"));
  console.log('host wrote', wr);
}
{
  console.log('--- I2C default (no handlers)');
  const b = fresh();
  line(b, 'from machine import I2C, Pin'); line(b, 'i2c = I2C(1, sda=Pin(2), scl=Pin(3))');
  console.log('scan:', line(b, 'print(i2c.scan())', 300));
}
{
  console.log('--- UART');
  const b = fresh(); const tx = [];
  b.mcu.uart[0].onByte = (v) => tx.push(v);
  console.log(line(b, 'from machine import UART, Pin'));
  console.log(line(b, 'u = UART(0, baudrate=115200, tx=Pin(0), rx=Pin(1))'));
  console.log('write:', line(b, "print(u.write(b'hello'))", 300));
  console.log('any:', line(b, 'print(u.any())'));
  b.mcu.uart[0].feedByte(104); b.mcu.uart[0].feedByte(105);
  b.run(2e6);
  console.log('read after feed:', line(b, 'print(u.read())'));
  console.log('host saw tx:', Buffer.from(tx).toString(), 'baud', b.mcu.uart[0].baudRate);
}
