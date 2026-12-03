import { build } from 'esbuild';
await build({
  entryPoints: [
    'src/main/index.ts',
    'src/main/worker.ts',
    'src/preload/index.ts',
  ],
  outdir: 'dist',
  outbase: 'src',
  outExtension: { '.js': '.cjs' },
  bundle: true,
  platform: 'node',
  format: 'cjs',
  external: ['electron'],
  target: 'node22',
  sourcemap: true,
});
