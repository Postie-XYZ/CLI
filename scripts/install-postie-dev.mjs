// Installs a `postie-dev` command that runs scripts/postie-dev.mjs from
// whichever Postie CLI checkout (or git worktree) the shell is currently in.
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'

const MARKER = '# postie-dev shim (Postie CLI repo: npm run dev:install)'

if (process.platform === 'win32') {
  console.error('postie-dev: the shim needs a POSIX shell. On Windows, use "npm run dev -- <command>" instead.')
  process.exit(1)
}

const binDir = resolve(process.env.POSTIE_DEV_BIN_DIR || join(homedir(), '.local', 'bin'))
const target = join(binDir, 'postie-dev')
const force = process.argv.includes('--force')

if (existsSync(target) && !readFileSync(target, 'utf8').includes(MARKER) && !force) {
  console.error(`postie-dev: ${target} exists and was not installed by this script. Re-run with --force to replace it.`)
  process.exit(1)
}

const shim = `#!/usr/bin/env bash
${MARKER}
# Runs the Postie CLI from the git checkout containing the current directory.
set -euo pipefail
root=$(git rev-parse --show-toplevel 2>/dev/null) || {
  echo "postie-dev: run this inside a Postie CLI checkout or worktree" >&2
  exit 1
}
script="$root/scripts/postie-dev.mjs"
if [ ! -f "$script" ]; then
  echo "postie-dev: $root has no scripts/postie-dev.mjs" >&2
  exit 1
fi
exec node "$script" "$@"
`

mkdirSync(binDir, { recursive: true })
writeFileSync(target, shim)
chmodSync(target, 0o755)
console.log(`Installed ${target}`)

const onPath = (process.env.PATH || '').split(delimiter).some((dir) => resolve(dir) === binDir)
if (!onPath) console.log(`Note: ${binDir} is not on your PATH. Add it to run "postie-dev" directly.`)
