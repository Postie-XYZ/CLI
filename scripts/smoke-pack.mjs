import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const appDir = resolve(root, 'apps/cli')
const pkg = JSON.parse(readFileSync(resolve(appDir, 'package.json'), 'utf8'))

const workDir = mkdtempSync(join(tmpdir(), 'postie-cli-smoke-'))
try {
  execFileSync('npm', ['pack', '--pack-destination', workDir], {
    cwd: appDir,
    stdio: 'pipe',
  })
  const filename = readdirSync(workDir).find((name) => name.endsWith('.tgz'))
  assert.ok(filename, 'npm pack did not produce a .tgz archive')

  const tarball = join(workDir, filename)
  const tarList = execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' })
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
  const paths = new Set(tarList.map((entry) => entry.replace(/^package\//, '')))

  for (const required of ['package.json', 'dist/cli.js', 'README.md', 'CHANGELOG.md', 'LICENSE', 'NOTICE']) {
    assert.ok(paths.has(required), `Tarball is missing ${required} (found: ${[...paths].join(', ')})`)
  }

  const installDir = join(workDir, 'install')
  execFileSync('mkdir', ['-p', installDir])
  execFileSync('npm', ['init', '-y'], { cwd: installDir, stdio: 'ignore' })
  execFileSync('npm', ['install', '--no-audit', '--no-fund', tarball], { cwd: installDir, stdio: 'pipe' })

  const installedPkg = JSON.parse(readFileSync(join(installDir, 'node_modules/postie-cli/package.json'), 'utf8'))
  assert.equal(installedPkg.dependencies, undefined, 'Published postie-cli must not declare runtime dependencies')

  const bin = join(installDir, 'node_modules/.bin/postie')
  const env = { ...process.env, HOME: join(workDir, 'home'), XDG_CONFIG_HOME: join(workDir, 'config') }

  const versionOut = execFileSync(bin, ['--version', '--json'], { encoding: 'utf8', env })
  const versionParsed = JSON.parse(versionOut)
  assert.equal(versionParsed.data.name, 'postie-cli')
  assert.equal(versionParsed.data.version, pkg.version)

  const helpOut = execFileSync(bin, ['--help'], { encoding: 'utf8', env })
  assert.match(helpOut, /postie/)

  const schemaOut = execFileSync(bin, ['schema', '--json'], { encoding: 'utf8', env })
  const schemaParsed = JSON.parse(schemaOut)
  assert.ok(Array.isArray(schemaParsed.data.operations) && schemaParsed.data.operations.length > 0)

  const compOut = execFileSync(bin, ['completion', 'bash'], { encoding: 'utf8', env })
  assert.match(compOut, /_postie/)

  console.log(`Tarball smoke test passed for ${filename} (${paths.size} files, v${pkg.version}).`)
} finally {
  rmSync(workDir, { recursive: true, force: true })
}
