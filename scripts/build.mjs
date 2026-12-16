import { chmodSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build } from 'esbuild'

const appDirArg = process.argv[2]
if (!appDirArg) {
  console.error('Usage: node scripts/build.mjs <app-dir>')
  process.exit(1)
}

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const appDir = resolve(root, appDirArg)
const pkg = JSON.parse(readFileSync(resolve(appDir, 'package.json'), 'utf8'))
const outdir = resolve(appDir, 'dist')
const outfile = resolve(outdir, 'cli.js')

mkdirSync(outdir, { recursive: true })

await build({
  entryPoints: [resolve(appDir, 'src/cli.ts')],
  outfile,
  bundle: true,
  format: 'esm',
  platform: 'node',
  target: 'node22',
  banner: {
    js: '#!/usr/bin/env node\n',
  },
  define: {
    __POSTIE_CLI_VERSION__: JSON.stringify(pkg.version),
  },
  logLevel: 'silent',
})

chmodSync(outfile, 0o755)
