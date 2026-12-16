import { createBoard } from './lib.mjs';
const b = createBoard();
b.run(5e9, () => b.connected); b.send('\r\n'); b.run(100e6, () => b.text().includes('>>>'));
async function cmd(s, ms = 2000e6) { b.clear(); b.send(s + '\r\n'); const t=Date.now(); const e0=b.clock.nanos; b.run(ms, () => /\r\n>>> $/.test(b.text())); console.log('>>>', s.slice(0,70), '=>', JSON.stringify(b.text().replace(s,'')), `[emu ${((b.clock.nanos-e0)/1e6).toFixed(1)}ms wall ${Date.now()-t}ms]`); }
await cmd('import os; print(os.listdir())');
await cmd("open('main.py','w').write('print(42)')");
await cmd('print(os.listdir())');
await cmd("print(open('main.py').read())");
await cmd('import machine,sys; print(sys.implementation, os.uname())');
await cmd('print(os.statvfs("/"))');
