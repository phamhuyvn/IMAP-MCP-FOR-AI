import { build } from 'esbuild';
import { rm } from 'node:fs/promises';

const workerOnly = process.argv.includes('--worker-only');
const common = { bundle: true, platform: 'node', target: 'node26', format: 'esm', logLevel: 'warning' };
// CommonJS dependencies inside an ESM bundle still call require().
const banner = { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" };

if (!workerOnly) await rm('dist', { recursive: true, force: true });

// The parser worker is one self-contained file, so the sandbox may read nothing but itself.
await build({ ...common, entryPoints: { 'parser-worker': 'src/modules/attachments/worker.ts' }, outdir: 'dist', outExtension: { '.js': '.mjs' }, banner });

if (!workerOnly) {
  await build({
    ...common,
    entryPoints: { main: 'src/main.ts', cli: 'src/cli/main.ts' },
    outdir: 'dist',
    sourcemap: false,
    // npm packages stay external; the workspace contracts package is TypeScript and gets bundled.
    plugins: [
      {
        name: 'external-npm',
        setup(b) {
          b.onResolve({ filter: /^[^./]/ }, (args) =>
            args.path.startsWith('@mailgateway/') ? undefined : { path: args.path, external: true },
          );
        },
      },
    ],
  });
}
