// Builds and runs the Postie CLI from this checkout, so a branch can be tried
// without touching an installed `postie`. Saved logins go to a separate dev
// profiles file unless POSTIE_CONFIG_PATH is already set.
import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { constants, homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')

function run(command, args, options) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.error) throw result.error
  return result
}

if (!existsSync(join(root, 'node_modules', 'esbuild'))) {
  console.error(`postie-dev: installing dependencies in ${root}`)
  const install = run('npm', ['ci', '--no-audit', '--no-fund'], {
    cwd: root,
    stdio: ['ignore', process.stderr, 'inherit'],
  })
  if (install.status !== 0) process.exit(install.status ?? 1)
}

const build = run(process.execPath, [join(root, 'scripts', 'build.mjs'), 'apps/cli'], { cwd: root })
if (build.status !== 0) {
  console.error('postie-dev: build failed')
  process.exit(build.status ?? 1)
}

if (process.stderr.isTTY) console.error(`postie-dev: running ${root}`)

const env = { ...process.env }
env.POSTIE_CONFIG_PATH ||= join(homedir(), '.config', 'postie-dev', 'profiles.json')

// `npm run dev` starts scripts in the repo root; INIT_CWD is where it was typed.
const cwd = process.env.INIT_CWD || process.cwd()
const cli = run(process.execPath, [join(root, 'apps', 'cli', 'dist', 'cli.js'), ...process.argv.slice(2)], {
  cwd,
  env,
})
if (cli.signal) process.exit(128 + (constants.signals[cli.signal] ?? 0))
process.exit(cli.status ?? 1)
