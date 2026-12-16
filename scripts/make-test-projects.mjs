// Bundles scripts/make-test-projects.ts with esbuild and runs it (writes test-projects/*.gth).
import { build } from 'esbuild';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'gatehouse-tp-'));
const outfile = join(dir, 'make.mjs');
await build({
  entryPoints: [fileURLToPath(new URL('./make-test-projects.ts', import.meta.url))],
  bundle: true, platform: 'node', format: 'esm', outfile, logLevel: 'error',
  define: { 'import.meta.url': JSON.stringify(pathToFileURL(join(process.cwd(), 'scripts', 'make-test-projects.ts')).href) },
});
await import(pathToFileURL(outfile).href);
