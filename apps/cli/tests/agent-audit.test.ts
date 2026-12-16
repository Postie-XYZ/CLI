import './isolate-home.ts'
// CLI 0.5.0 (#508 agent audit): checksums, folder paths, `dispatch info`,
// per-command help, plain errors, sign-in checks and race-safe renewal.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { ALL_COMMANDS, renewSession, runCli } from '../src/commands.ts'
import { EXIT_CODES } from '@postie-internal/cli-common/errors'
import type { CliIo } from '@postie-internal/cli-common/output'
import { saveProfiles } from '@postie-internal/client/profiles'

const API = 'https://api.example.test'
const STORAGE = 'https://storage.example'
const ENV = { POSTIE_TOKEN: 'sk_test_dispatch', POSTIE_API_URL: API }
const WS = '/v1/workspaces/ws_1/dispatch'
const space = { id: 'sp_1', kind: 'personal', name: 'Alex', quotaBytes: 100, usedBytes: 0, reservedBytes: 0, availableBytes: 100 }

function captureIo(options: { isTTY?: boolean } = {}) {
  let stdout = ''
  let stderr = ''
  const io: CliIo = {
    stdout: (text) => { stdout += text },
    stderr: (text) => { stderr += text },
    isTTY: options.isTTY ?? false,
    readStdin: async () => '',
  }
  return { io, out: () => stdout, err: () => stderr }
}

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': 'req_t' } })
const jwt = (expSeconds: number, tag: string) => `eyJhbGciOiJSUzI1NiJ9.${Buffer.from(JSON.stringify({ exp: expSeconds })).toString('base64url')}.${tag}`

interface Call { method: string; url: string; body?: any }
function fakeFetch(routes: Record<string, (call: Call) => Response>, storage?: (call: Call) => Response) {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const raw = init?.body
    const call: Call = { method: init?.method ?? 'GET', url, body: typeof raw === 'string' ? JSON.parse(raw) : raw }
    calls.push(call)
    if (url.startsWith(STORAGE)) return storage!(call)
    const parsed = new URL(url)
    const route = routes[`${call.method} ${parsed.pathname}${parsed.search}`] ?? routes[`${call.method} ${parsed.pathname}`]
    assert.ok(route, `unexpected API call ${call.method} ${parsed.pathname}${parsed.search}`)
    return route(call)
  }) as typeof fetch
  return { fetchImpl, calls }
}

function withDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'postie-cli-audit-'))
  return work(dir).finally(() => rmSync(dir, { recursive: true, force: true }))
}

const folder = (id: string, name: string) => ({ id, kind: 'folder', name, sizeBytes: 0 })

test('upload sends the file SHA-256, into a folder given as a path, and shows it', () => withDir(async (dir) => {
  const path = join(dir, 'report.txt')
  writeFileSync(path, '0123456789')
  const sha = createHash('sha256').update('0123456789').digest('hex')
  const { fetchImpl, calls } = fakeFetch({
    [`GET ${WS}/items?view=files`]: () => json({ data: { items: [folder('f_t', 'Transfer')] }, requestId: 'r' }),
    [`GET ${WS}/items?folderId=f_t&view=files`]: () => json({ data: { items: [folder('f_26', '2026')] }, requestId: 'r' }),
    [`POST ${WS}/uploads`]: () => json({ data: { mode: 'multipart', sessionId: 'up_1', partSizeBytes: 10, partCount: 1, expiresAt: Date.now() + 3_600_000, parts: [{ partNumber: 1, url: `${STORAGE}/p/1`, method: 'PUT', headers: {}, contentLength: 10, expiresAt: Date.now() + 600_000 }], space }, requestId: 'r' }),
    [`POST ${WS}/uploads/up_1/complete`]: () => json({ data: { item: { id: 'it_1', kind: 'file', name: 'report.txt', sizeBytes: 10, sha256: sha }, space }, requestId: 'r' }),
  }, () => new Response(null, { status: 200, headers: { etag: '"e1"' } }))
  const cap = captureIo({ isTTY: true })
  const code = await runCli(['dispatch', 'upload', path, '--folder', '/transfer/2026', '--workspace', 'ws_1'], { io: cap.io, env: ENV, fetchImpl })
  assert.equal(code, EXIT_CODES.ok, cap.err())
  const start = calls.find((call) => call.url.endsWith('/uploads'))
  assert.equal(start?.body.sha256, sha)
  assert.equal(start?.body.parentId, 'f_26', 'the path is found folder by folder, ignoring case')
  assert.match(cap.out(), new RegExp(`SHA-256 ${sha}\n`))
  assert.doesNotMatch(cap.out(), /not stored/)
}))

test('an older server that keeps no checksum is reported plainly, and a missing folder is named', () => withDir(async (dir) => {
  const path = join(dir, 'empty.txt')
  writeFileSync(path, '')
  const { fetchImpl } = fakeFetch({
    [`POST ${WS}/uploads`]: () => json({ data: { mode: 'immediate', item: { id: 'it_0', kind: 'file', name: 'empty.txt', sizeBytes: 0 }, space }, requestId: 'r' }),
    [`GET ${WS}/items?view=files`]: () => json({ data: { items: [folder('f_t', 'Transfer')] }, requestId: 'r' }),
  })
  const cap = captureIo({ isTTY: true })
  assert.equal(await runCli(['dispatch', 'upload', path, '--workspace', 'ws_1'], { io: cap.io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  assert.match(cap.out(), /not stored: this server does not keep checksums yet/)

  const missing = captureIo()
  assert.equal(await runCli(['dispatch', 'list', '--folder', '/Nope', '--workspace', 'ws_1'], { io: missing.io, env: ENV, fetchImpl }), EXIT_CODES.notFound)
  assert.match(JSON.parse(missing.out()).error.message, /No folder named "Nope" in \//)
}))

test('search results show each item\'s folder path', async () => {
  const { fetchImpl } = fakeFetch({
    [`GET ${WS}/items?q=lbs&view=files`]: () => json({ data: { items: [
      { id: 'it_1', kind: 'file', name: 'lbs.tar.gz', sizeBytes: 2048, path: [{ id: 'f_t', name: 'Transfer' }] },
      { id: 'it_2', kind: 'file', name: 'lbs.txt', sizeBytes: 5, path: [] },
    ] }, requestId: 'r' }),
  })
  const cap = captureIo({ isTTY: true })
  assert.equal(await runCli(['dispatch', 'list', '--q', 'lbs', '--workspace', 'ws_1'], { io: cap.io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  assert.match(cap.out(), /it_1 {2}\/Transfer\/lbs\.tar\.gz {2}2\.0 KB/)
  assert.match(cap.out(), /it_2 {2}\/lbs\.txt {2}5 B/)
})

test('dispatch info shows where a file is and its checksum; an older server says it is not supported', async () => {
  const detail = {
    item: { id: 'it_1', kind: 'file', name: 'a.tar.gz', sizeBytes: 2643565680, mimeType: 'application/gzip', sha256: 'ab'.repeat(32), versionCount: 2, updatedAt: Date.UTC(2026, 11, 13, 10, 0) },
    space: { id: 'sp_1', kind: 'personal', name: 'My files' },
    path: [{ id: 'f_t', name: 'Transfer' }],
    role: 'manager',
  }
  const { fetchImpl } = fakeFetch({ [`GET ${WS}/items/it_1`]: () => json({ data: detail, requestId: 'r' }) })
  const cap = captureIo({ isTTY: true })
  assert.equal(await runCli(['dispatch', 'info', 'it_1', '--workspace', 'ws_1'], { io: cap.io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  assert.match(cap.out(), /Where {5}My files \/Transfer/)
  assert.match(cap.out(), new RegExp(`SHA-256 {3}${'ab'.repeat(32)}`))
  assert.match(cap.out(), /2643565680 bytes/)
  assert.match(cap.out(), /Versions {2}2 earlier/)

  const old = fakeFetch({ [`GET ${WS}/items/it_1`]: () => json({ error: { code: 'not_found', message: 'No API operation has this path. See /v1/openapi.json.', docsUrl: 'https://api.example.test/v1/docs/errors' }, requestId: 'r' }, 404) })
  const oldCap = captureIo()
  assert.equal(await runCli(['dispatch', 'info', 'it_1', '--workspace', 'ws_1'], { io: oldCap.io, env: ENV, fetchImpl: old.fetchImpl }), EXIT_CODES.unavailable)
  assert.match(JSON.parse(oldCap.out()).error.message, /does not support "dispatch info" yet/)
})

test('every group lists only its direct children, including single-child and nested groups', async () => {
  const groups = new Map<string, Set<string>>()
  for (const { command } of ALL_COMMANDS) {
    const words = command.split(' ')
    words.forEach((word, index) => {
      const parent = words.slice(0, index).join(' ')
      if (!groups.has(parent)) groups.set(parent, new Set())
      groups.get(parent)?.add(word)
    })
  }
  for (const [parent, children] of groups) {
    const path = parent ? parent.split(' ') : []
    for (const suffix of [[], ['-h'], ['--help']]) {
      const cap = captureIo({ isTTY: true })
      assert.equal(await runCli([...path, ...suffix], { io: cap.io, env: {} }), EXIT_CODES.ok, parent)
      const list = cap.out().split('Commands:\n')[1].split('\n\n')[0]
      assert.deepEqual(list.split('\n').map(line => line.trim().split(' ')[0]), [...children], parent)
    }
  }
})

test('each operation explains its flags offline, even after an incomplete value flag', async () => {
  for (const { command, usage } of ALL_COMMANDS) {
    const cap = captureIo({ isTTY: true })
    const argv = [...command.split(' '), '--profile', '-h']
    assert.equal(await runCli(argv, { io: cap.io, env: {} }), EXIT_CODES.ok, command)
    assert.doesNotMatch(cap.out(), /undefined/)
    assert.ok(cap.out().includes('Examples:\n  postie ' + command), command)
    for (const [flag] of usage.matchAll(/--[\w-]+/g)) {
      assert.match(cap.out(), new RegExp('^  ' + flag + ' +\\S', 'm'), command)
    }
  }
})

test('a mistyped nested group cannot fall back to a successful parent listing', async () => {
  const cap = captureIo({ isTTY: true })
  assert.equal(await runCli(['dispatch', 'shrae', '--help'], { io: cap.io, env: {} }), EXIT_CODES.invalidInput)
  assert.equal(cap.out(), '')
})

test('help for a group or one command shows only those commands', async () => {
  const group = captureIo({ isTTY: true })
  assert.equal(await runCli(['dispatch', '--help'], { io: group.io, env: {} }), EXIT_CODES.ok)
  assert.match(group.out(), /postie dispatch <command>/)
  assert.match(group.out(), /^  upload +Upload/m)
  assert.doesNotMatch(group.out(), /auth login|drafts/)

  const bare = captureIo({ isTTY: true })
  assert.equal(await runCli(['dispatch'], { io: bare.io, env: {} }), EXIT_CODES.ok)
  assert.equal(bare.out(), group.out(), '"postie dispatch" alone shows the same help')

  const one = captureIo({ isTTY: true })
  assert.equal(await runCli(['dispatch', 'upload', './some-file.txt', '--help'], { io: one.io, env: {} }), EXIT_CODES.ok)
  assert.match(one.out(), /^Upload a file\./)
  assert.match(one.out(), /Usage:\s+postie dispatch upload <path>/)

  const machine = captureIo()
  assert.equal(await runCli(['auth', '--help'], { io: machine.io, env: {} }), EXIT_CODES.ok)
  const data = JSON.parse(machine.out()).data
  assert.equal(data.topic, 'auth')
  assert.ok(data.commands.every((spec: { command: string }) => spec.command.startsWith('auth ')))

  const unknown = captureIo()
  assert.equal(await runCli(['nonsense', '--help'], { io: unknown.io, env: {} }), EXIT_CODES.invalidInput)

  const full = captureIo({ isTTY: true })
  await runCli(['--help'], { io: full.io, env: {} })
  assert.doesNotMatch(full.out(), /Exit codes/, 'the main help no longer lists exit codes')
})

test('errors for people are plain, with what to do next; JSON keeps the code', async () => {
  const { fetchImpl } = fakeFetch({
    [`GET ${WS}/items/it_x`]: () => json({ error: { code: 'not_found', message: 'Item not found.', docsUrl: 'https://api.example.test/v1/docs/errors' }, requestId: 'req_nf' }, 404),
  })
  const person = captureIo({ isTTY: true })
  assert.equal(await runCli(['dispatch', 'info', 'it_x', '--workspace', 'ws_1'], { io: person.io, env: ENV, fetchImpl }), EXIT_CODES.notFound)
  assert.equal(person.err(), 'Error: Item not found.\nCheck the ID or name.\nReference: req_nf\n')

  const usage = captureIo({ isTTY: true })
  await runCli(['dispatch', 'info'], { io: usage.io, env: ENV })
  assert.equal(usage.err(), 'Error: Missing required argument <itemId>.\nUsage: postie dispatch info <itemId> [options]\nSee "postie dispatch info --help".\n')

  const script = captureIo()
  await runCli(['dispatch', 'info', 'it_x', '--workspace', 'ws_1'], { io: script.io, env: ENV, fetchImpl })
  assert.equal(JSON.parse(script.out()).error.code, 'not_found')
})

test('renewal uses a sign-in another command already renewed, and keeps WorkOS\'s reason', () => withDir(async (dir) => {
  const configPath = join(dir, 'profiles.json')
  const future = Math.floor(Date.now() / 1000) + 3600
  const stale = jwt(Math.floor(Date.now() / 1000) - 10, 'old')
  const newer = jwt(future, 'new')
  const save = (token: string, refreshToken: string) => saveProfiles({
    version: 1,
    activeProfile: 'p',
    profiles: { p: { kind: 'session', token, refreshToken, clientId: 'client_x', apiUrl: API, updatedAt: new Date().toISOString() } },
  }, configPath)

  // Another command already renewed: no WorkOS call at all.
  save(newer, 'rt_2')
  let workosCalls = 0
  const refused: typeof fetch = async () => { workosCalls += 1; return json({ error: 'invalid_grant', error_description: 'Session has ended.' }, 400) }
  const reused = await renewSession({ configPath, profileName: 'p', clientId: 'client_x', refreshToken: 'rt_1', staleToken: stale, fetchImpl: refused })
  assert.equal(reused.accessToken, newer)
  assert.equal(workosCalls, 0)

  // WorkOS refuses and nobody else renewed: the reason and the exact sign-in command are given.
  save(stale, 'rt_1')
  await assert.rejects(
    renewSession({ configPath, profileName: 'p', clientId: 'client_x', refreshToken: 'rt_1', staleToken: stale, fetchImpl: refused }),
    (error: Error) => /\(WorkOS: Session has ended\)\./.test(error.message) && error.message.includes(`postie auth login --api-url ${API} --profile p`),
  )

  // WorkOS refuses because another command renewed meanwhile: that sign-in is used.
  save(stale, 'rt_1')
  const racing: typeof fetch = async () => { save(newer, 'rt_3'); return json({ error: 'invalid_grant' }, 400) }
  const raced = await renewSession({ configPath, profileName: 'p', clientId: 'client_x', refreshToken: 'rt_1', staleToken: stale, fetchImpl: racing })
  assert.equal(raced.accessToken, newer)

  // A normal renewal saves the new tokens and never prints them.
  save(stale, 'rt_1')
  const fresh = jwt(future, 'fresh')
  const ok: typeof fetch = async () => json({ access_token: fresh, refresh_token: 'rt_new' })
  assert.equal((await renewSession({ configPath, profileName: 'p', clientId: 'client_x', refreshToken: 'rt_1', staleToken: stale, fetchImpl: ok })).refreshToken, 'rt_new')
  assert.ok(readFileSync(configPath, 'utf8').includes('rt_new'))
}))

test('auth list --check tries each profile against its own server', () => withDir(async (dir) => {
  const configPath = join(dir, 'profiles.json')
  const future = Math.floor(Date.now() / 1000) + 3600
  saveProfiles({
    version: 1,
    activeProfile: 'good',
    profiles: {
      good: { kind: 'api_key', token: 'sk_good', apiUrl: API, updatedAt: '2026-12-13T00:00:00Z' },
      revoked: { kind: 'api_key', token: 'sk_revoked', apiUrl: 'https://api.gopostie.xyz', updatedAt: '2026-12-13T00:00:00Z' },
      ended: { kind: 'session', token: jwt(future, 'ended'), refreshToken: 'rt_dead', clientId: 'client_x', apiUrl: API, updatedAt: '2026-12-13T00:00:00Z' },
    },
  }, configPath)
  const seen: string[] = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = String(input)
    const auth = String((init?.headers as Record<string, string>)?.Authorization ?? '')
    seen.push(`${new URL(url).host} ${auth}`)
    if (url.includes('/user_management/authenticate')) return json({ error: 'invalid_grant', error_description: 'Session has ended.' }, 400)
    if (auth === 'Bearer sk_good') return json({ data: { kind: 'user_key' }, requestId: 'r' })
    return json({ error: { code: 'unauthenticated', message: 'Send a valid token.', docsUrl: 'https://api.example.test/v1/docs/errors' }, requestId: 'r' }, 401)
  }
  const cap = captureIo()
  assert.equal(await runCli(['auth', 'list', '--check'], { io: cap.io, env: {}, configPath, fetchImpl }), EXIT_CODES.ok)
  const rows = Object.fromEntries(JSON.parse(cap.out()).data.profiles.map((row: { name: string; check: { status: string } }) => [row.name, row.check.status]))
  assert.deepEqual(rows, { good: 'ok', revoked: 'rejected', ended: 'expired' })
  assert.ok(seen.includes('api.gopostie.xyz Bearer sk_revoked'), 'each profile goes to its own server')
  assert.ok(!cap.out().includes('sk_good') && !cap.out().includes('rt_dead'), 'no token is printed')

  const plain = captureIo()
  await runCli(['auth', 'list'], { io: plain.io, env: {}, configPath, fetchImpl: async () => { throw new Error('no network without --check') } })
  assert.equal(JSON.parse(plain.out()).data.profiles[0].check, undefined)
}))
