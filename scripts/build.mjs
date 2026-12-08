// Compile the dsh plugin bundle: every src plugin becomes a dist/*.js ESM
// file. Bare package imports (@deepseek-ai/*, node builtins) stay external;
// relative imports (models.ts) are inlined into each bundle. esbuild ships a
// prebuilt binary per OS and CPU, so npm install on any platform produces the
// right one. The dsh Web UI loads the dist files through patches/bvp-web.yml.
import { build } from 'esbuild'
import { readdirSync } from 'node:fs'

const entries = readdirSync('src')
  .filter((f) => f.endsWith('.ts') && f !== 'models.ts')
  .map((f) => `src/${f}`)

await build({
  entryPoints: entries,
  outdir: 'dist',
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node20',
  packages: 'external',
  logLevel: 'info',
})