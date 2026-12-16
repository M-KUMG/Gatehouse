import sys
from littlefs import LittleFS
src, out = sys.argv[1], sys.argv[2]
fs = LittleFS(block_size=4096, block_count=352, prog_size=256)
with open(src, 'rb') as f, fs.open('main.py', 'wb') as g:
    g.write(f.read())
open(out, 'wb').write(fs.context.buffer)
print('ok', len(fs.context.buffer))
