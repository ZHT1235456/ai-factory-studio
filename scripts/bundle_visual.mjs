import { build } from 'esbuild';
await build({
  entryPoints: ['frontend/src/renderer/dataset.ts'],
  outfile: process.argv[2],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  minify: true,
});
