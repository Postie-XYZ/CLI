import './isolate-home.ts'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { runCli } from '../src/commands.ts'
import { EXIT_CODES } from '@postie-internal/cli-common/errors'
import type { CliIo } from '@postie-internal/cli-common/output'

const API = 'https://api.example.test'
const STORAGE = 'https://storage.example'
const ENV = { POSTIE_TOKEN: 'sk_test_dispatch', POSTIE_API_URL: API }
const WS = '/v1/workspaces/ws_1/dispatch'

function captureIo(options: { isTTY?: boolean; stdin?: string } = {}) {
  let stdout = ''
  let stderr = ''
  const bytes: Uint8Array[] = []
  const io: CliIo = {
    stdout: (text) => { stdout += text },
    stderr: (text) => { stderr += text },
    isTTY: options.isTTY ?? false,
    readStdin: async () => options.stdin ?? '',
    writeBytes: async (chunk) => { bytes.push(chunk) },
  }
  return { io, out: () => stdout, err: () => stderr, bytes: () => Buffer.concat(bytes).toString('utf8') }
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'x-request-id': 'req_d' } })
}

interface Call { method: string; url: string; body?: any; headers: Record<string, string>; redirect?: RequestInit['redirect'] }

/** A fake API and storage. `routes` answers by "METHOD path"; anything at STORAGE goes to `storage`. */
function fakeFetch(routes: Record<string, (call: Call) => Response>, storage?: (call: Call) => Response) {
  const calls: Call[] = []
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input)
    const headers = Object.fromEntries(new Headers(init?.headers).entries())
    const raw = init?.body
    const body = typeof raw === 'string' ? JSON.parse(raw) : raw
    const call: Call = { method: init?.method ?? 'GET', url, body, headers, redirect: init?.redirect }
    calls.push(call)
    if (url.startsWith(STORAGE)) {
      assert.ok(storage, `unexpected storage call ${url}`)
      return storage(call)
    }
    const { pathname } = new URL(url)
    const route = routes[`${call.method} ${pathname}`]
    assert.ok(route, `unexpected API call ${call.method} ${pathname}`)
    return route(call)
  }) as typeof fetch
  return { fetchImpl, calls }
}

const part = (partNumber: number, contentLength: number, expiresAt = Date.now() + 600_000) => ({
  partNumber, url: `${STORAGE}/part/${partNumber}`, method: 'PUT', headers: { 'content-type': 'application/octet-stream' }, contentLength, expiresAt,
})
const space = { id: 'sp_1', kind: 'personal', name: 'Alex', quotaBytes: 100, usedBytes: 0, reservedBytes: 0, availableBytes: 100 }
const noSleep = async () => {}

function withDir<T>(work: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), 'postie-cli-dispatch-'))
  return work(dir).finally(() => rmSync(dir, { recursive: true, force: true }))
}

test('upload sends parts straight to storage without the credential, retries, re-signs and completes', () => withDir(async (dir) => {
  const path = join(dir, 'report.txt')
  writeFileSync(path, '0123456789')
  let failedOnce = false
  const { fetchImpl, calls } = fakeFetch({
    [`POST ${WS}/uploads`]: () => json({ data: { mode: 'multipart', sessionId: 'up_1', partSizeBytes: 4, partCount: 3, expiresAt: Date.now() + 3_600_000, parts: [part(1, 4), part(2, 4, Date.now() + 1_000)], space }, requestId: 'req_s' }),
    [`POST ${WS}/uploads/up_1/parts`]: (call) => json({ data: { parts: call.body.partNumbers.map((n: number) => part(n, n === 3 ? 2 : 4)) }, requestId: 'req_p' }),
    [`POST ${WS}/uploads/up_1/complete`]: () => json({ data: { item: { id: 'it_1', name: 'report.txt', sizeBytes: 10 }, space }, requestId: 'req_c' }),
  }, (call) => {
    if (call.url.endsWith('/part/1') && !failedOnce) { failedOnce = true; return new Response('busy', { status: 500 }) }
    return new Response(null, { status: 200, headers: { etag: `"etag-${call.url.at(-1)}"` } })
  })
  const cap = captureIo()
  const code = await runCli(['dispatch', 'upload', path, '--workspace', 'ws_1'], { io: cap.io, env: ENV, fetchImpl, sleep: noSleep })
  assert.equal(code, EXIT_CODES.ok, cap.out())

  const puts = calls.filter((call) => call.url.startsWith(STORAGE))
  for (const put of puts) {
    assert.equal(put.headers.authorization, undefined, 'storage never gets the API credential')
    assert.equal(put.redirect, 'error', 'storage requests refuse redirects')
  }
  assert.equal(puts.filter((put) => put.url.endsWith('/part/1')).length, 2, 'a failed part is retried')
  const sign = calls.find((call) => call.url.endsWith('/uploads/up_1/parts'))
  assert.deepEqual(sign?.body.partNumbers, [2, 3], 'the nearly expired part 2 is signed again with part 3')
  assert.equal(Buffer.from(puts.find((put) => put.url.endsWith('/part/3'))?.body as Uint8Array).toString(), '89')
  const complete = calls.find((call) => call.url.endsWith('/complete'))
  assert.deepEqual(complete?.body.parts, [1, 2, 3].map((partNumber) => ({ partNumber, etag: `"etag-${partNumber}"` })))
  assert.equal(JSON.parse(cap.out()).data.item.id, 'it_1')
}))

test('a failed upload is aborted so its space is freed', () => withDir(async (dir) => {
  const path = join(dir, 'big.bin')
  writeFileSync(path, 'abcdef')
  const { fetchImpl, calls } = fakeFetch({
    [`POST ${WS}/uploads`]: () => json({ data: { mode: 'multipart', sessionId: 'up_2', partSizeBytes: 6, partCount: 1, expiresAt: Date.now() + 3_600_000, parts: [part(1, 6)], space }, requestId: 'req_s' }),
    [`POST ${WS}/uploads/up_2/abort`]: () => json({ data: { aborted: true, space }, requestId: 'req_a' }),
  }, () => new Response('nope', { status: 500 }))
  const cap = captureIo()
  const code = await runCli(['dispatch', 'upload', path, '--workspace', 'ws_1'], { io: cap.io, env: ENV, fetchImpl, sleep: noSleep })
  assert.equal(code, EXIT_CODES.unavailable)
  assert.equal(calls.filter((call) => call.url.startsWith(STORAGE)).length, 3, 'three tries per part')
  assert.ok(calls.some((call) => call.url.endsWith('/uploads/up_2/abort')))
  assert.equal(JSON.parse(cap.out()).error.code, 'storage_unavailable')
}))

test('an empty file is saved at once, with no storage calls', () => withDir(async (dir) => {
  const path = join(dir, 'empty.txt')
  writeFileSync(path, '')
  const { fetchImpl, calls } = fakeFetch({
    [`POST ${WS}/uploads`]: (call) => {
      assert.equal(call.body.sizeBytes, 0)
      assert.equal(call.body.filename, 'renamed.txt')
      assert.equal(call.body.parentId, 'fo_1')
      return json({ data: { mode: 'immediate', item: { id: 'it_0', name: 'renamed.txt', sizeBytes: 0 }, space }, requestId: 'req_s' })
    },
  })
  const cap = captureIo()
  assert.equal(await runCli(['dispatch', 'upload', path, '--workspace', 'ws_1', '--name', 'renamed.txt', '--folder', 'fo_1'], { io: cap.io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  assert.equal(calls.length, 1)
}))

test('download saves through a signed link, refuses to overwrite, and leaves no partial file', () => withDir(async (dir) => {
  const out = join(dir, 'notes.txt')
  let body = 'hello dispatch'
  let size = 14
  const { fetchImpl, calls } = fakeFetch({
    [`GET ${WS}/items/it_1/download`]: () => json({ data: { url: `${STORAGE}/get/it_1`, filename: '../../notes.txt', contentType: 'text/plain', sizeBytes: size, expiresAt: Date.now() + 60_000 }, requestId: 'req_l' }),
  }, () => new Response(body, { status: 200 }))
  const run = (...extra: string[]) => {
    const cap = captureIo()
    return runCli(['dispatch', 'download', 'it_1', '--workspace', 'ws_1', '--out', out, ...extra], { io: cap.io, env: ENV, fetchImpl }).then((code) => ({ code, cap }))
  }

  assert.equal((await run()).code, EXIT_CODES.ok)
  assert.equal(readFileSync(out, 'utf8'), 'hello dispatch')
  const get = calls.find((call) => call.url.startsWith(STORAGE))
  assert.equal(get?.headers.authorization, undefined)
  assert.equal(get?.redirect, 'error')

  const again = await run()
  assert.equal(again.code, EXIT_CODES.invalidInput)
  assert.equal(JSON.parse(again.cap.out()).error.code, 'file_exists')

  body = 'short'
  assert.equal((await run('--force')).code, EXIT_CODES.unavailable, 'a short download fails')
  assert.equal(readFileSync(out, 'utf8'), 'hello dispatch', 'the old file is untouched')
  assert.deepEqual(readdirSync(dir), ['notes.txt'], 'no partial file is left behind')

  size = 5
  const stdout = captureIo()
  assert.equal(await runCli(['dispatch', 'download', 'it_1', '--workspace', 'ws_1', '--out', '-'], { io: stdout.io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  assert.equal(stdout.bytes(), 'short')
  assert.equal(stdout.out(), '', 'stdout carries only the file')
}))

test('download without --out uses only the file name the server gives', () => withDir(async (dir) => {
  const { fetchImpl } = fakeFetch({
    [`GET ${WS}/items/it_1/download`]: () => json({ data: { url: `${STORAGE}/get/it_1`, filename: '../escape.txt', contentType: 'text/plain', expiresAt: Date.now() + 60_000 }, requestId: 'req_l' }),
  }, () => new Response('x', { status: 200 }))
  const cwd = process.cwd()
  process.chdir(dir)
  try {
    assert.equal(await runCli(['dispatch', 'download', 'it_1', '--workspace', 'ws_1'], { io: captureIo().io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  } finally {
    process.chdir(cwd)
  }
  assert.ok(existsSync(join(dir, 'escape.txt')))
}))

test('trash sends at most 200 items per call and lists what was not done', async () => {
  const ids = Array.from({ length: 205 }, (_, index) => `it_${index}`)
  const sizes: number[] = []
  const { fetchImpl } = fakeFetch({
    [`POST ${WS}/items/trash`]: (call) => {
      sizes.push(call.body.itemIds.length)
      const [first, ...rest] = call.body.itemIds as string[]
      return json({ data: { done: rest, failed: [{ id: first, message: 'You cannot change this item.' }] }, requestId: 'req_t' })
    },
  })
  const cap = captureIo({ isTTY: true })
  assert.equal(await runCli(['dispatch', 'trash', ...ids, 'it_0', '--workspace', 'ws_1'], { io: cap.io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  assert.deepEqual(sizes, [200, 5], 'duplicates dropped, then split')
  assert.match(cap.out(), /Moved to Trash: 203/)
  assert.match(cap.out(), /Not done it_0: You cannot change this item\./)
})

test('share create reads a password from stdin only, and prints the link once', async () => {
  const bodies: any[] = []
  const { fetchImpl } = fakeFetch({
    [`POST ${WS}/items/it_1/share-links`]: (call) => {
      bodies.push(call.body)
      return json({ data: { link: { id: 'sl_1', expiresAt: 1 }, url: 'https://dispatch.example.test/s/secret' }, requestId: 'req_sh' })
    },
  })
  const refused = captureIo()
  assert.equal(await runCli(['dispatch', 'share-links', 'create', 'it_1', '--workspace', 'ws_1', '--access', 'password'], { io: refused.io, env: ENV, fetchImpl }), EXIT_CODES.invalidInput)
  assert.equal(bodies.length, 0)

  const cap = captureIo({ isTTY: true, stdin: 'correct horse\n' })
  assert.equal(await runCli(['dispatch', 'share-links', 'create', 'it_1', '--workspace', 'ws_1', '--access', 'password', '--password-stdin', '--days', '3'], { io: cap.io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  assert.deepEqual(bodies[0], { access: 'password', expiresInDays: 3, password: 'correct horse' })
  assert.match(cap.out(), /https:\/\/dispatch\.example\.test\/s\/secret/)

  const email = captureIo()
  assert.equal(await runCli(['dispatch', 'share-links', 'create', 'it_1', '--workspace', 'ws_1', '--access', 'email', '--to', 'a@example.com,b@example.com'], { io: email.io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  assert.deepEqual(bodies[1], { access: 'email', expiresInDays: 14, recipients: ['a@example.com', 'b@example.com'] })
})

test('view opens the browser only for a person at a terminal', async () => {
  const { fetchImpl } = fakeFetch({
    [`GET ${WS}/items/it_1/preview`]: () => json({ data: { url: `${STORAGE}/view/it_1`, contentType: 'image/png', kind: 'image', expiresAt: Date.now() + 300_000 }, requestId: 'req_v' }),
  })
  const opened: string[] = []
  const openBrowser = (url: string) => { opened.push(url) }
  await runCli(['dispatch', 'view', 'it_1', '--workspace', 'ws_1'], { io: captureIo({ isTTY: true }).io, env: ENV, fetchImpl, openBrowser })
  await runCli(['dispatch', 'view', 'it_1', '--workspace', 'ws_1', '--no-browser'], { io: captureIo({ isTTY: true }).io, env: ENV, fetchImpl, openBrowser })
  await runCli(['dispatch', 'view', 'it_1', '--workspace', 'ws_1'], { io: captureIo().io, env: ENV, fetchImpl, openBrowser })
  assert.deepEqual(opened, [`${STORAGE}/view/it_1`])
})

test('a Dispatch command picks the one workspace where Dispatch is allowed', async () => {
  const { fetchImpl, calls } = fakeFetch({
    'GET /v1/me': () => json({ data: { kind: 'person', workspaceId: null }, requestId: 'req_me' }),
    'GET /v1/workspaces': () => json({ data: [
      { id: 'ws_mail', name: 'Mail only', access: { mail: true, dispatch: false } },
      { id: 'ws_files', name: 'Files', access: { mail: false, dispatch: true } },
    ], nextCursor: null, requestId: 'req_ws' }),
    'GET /v1/workspaces/ws_files/dispatch/spaces': () => json({ data: [{ ...space, role: 'manager' }], nextCursor: null, requestId: 'req_sp' }),
  })
  const cap = captureIo()
  assert.equal(await runCli(['dispatch', 'spaces', 'list'], { io: cap.io, env: ENV, fetchImpl }), EXIT_CODES.ok, cap.out())
  assert.ok(calls.some((call) => call.url.endsWith('/v1/workspaces/ws_files/dispatch/spaces')))
})

test('list maps --trash and --shared to views, and refuses both', async () => {
  const views: string[] = []
  const { fetchImpl } = fakeFetch({
    [`GET ${WS}/items`]: (call) => {
      views.push(new URL(call.url).searchParams.get('view') ?? '')
      return json({ data: { view: 'files', space: null, folder: null, breadcrumbs: [], query: '', items: [] }, requestId: 'req_i' })
    },
  })
  for (const flag of [[], ['--trash'], ['--shared']]) {
    assert.equal(await runCli(['dispatch', 'list', '--workspace', 'ws_1', ...flag], { io: captureIo().io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  }
  assert.deepEqual(views, ['files', 'trash', 'shared-with-me'])
  assert.equal(await runCli(['dispatch', 'list', '--workspace', 'ws_1', '--trash', '--shared'], { io: captureIo().io, env: ENV, fetchImpl }), EXIT_CODES.invalidInput)
})

test('Ctrl+C while the upload is starting still hands the reserved space back', () => withDir(async (dir) => {
  const path = join(dir, 'big.bin')
  writeFileSync(path, 'abcdef')
  let interrupt = () => {}
  const { fetchImpl, calls } = fakeFetch({
    [`POST ${WS}/uploads`]: () => {
      interrupt() // pressed while the server is still answering
      return json({ data: { mode: 'multipart', sessionId: 'up_3', partSizeBytes: 6, partCount: 1, expiresAt: Date.now() + 3_600_000, parts: [part(1, 6)], space }, requestId: 'req_s' })
    },
    [`POST ${WS}/uploads/up_3/abort`]: () => json({ data: { aborted: true, space }, requestId: 'req_a' }),
  })
  const cap = captureIo()
  const code = await runCli(['dispatch', 'upload', path, '--workspace', 'ws_1'], {
    io: cap.io, env: ENV, fetchImpl, sleep: noSleep,
    onInterrupt: (handler) => { interrupt = handler; return () => { interrupt = () => {} } },
  })
  assert.equal(code, EXIT_CODES.unexpected)
  assert.equal(JSON.parse(cap.out()).error.code, 'cancelled')
  assert.ok(calls.some((call) => call.url.endsWith('/uploads/up_3/abort')), 'the session is aborted')
  assert.equal(calls.filter((call) => call.url.startsWith(STORAGE)).length, 0, 'no part is sent')
}))

test('Ctrl+C during the parts aborts the upload and stops listening afterwards', () => withDir(async (dir) => {
  const path = join(dir, 'big.bin')
  writeFileSync(path, '0123456789')
  let interrupt = () => {}
  let listening = false
  const { fetchImpl, calls } = fakeFetch({
    [`POST ${WS}/uploads`]: () => json({ data: { mode: 'multipart', sessionId: 'up_4', partSizeBytes: 5, partCount: 2, expiresAt: Date.now() + 3_600_000, parts: [part(1, 5), part(2, 5)], space }, requestId: 'req_s' }),
    [`POST ${WS}/uploads/up_4/abort`]: () => json({ data: { aborted: true, space }, requestId: 'req_a' }),
  }, (call) => {
    if (call.url.endsWith('/part/1')) interrupt()
    return new Response(null, { status: 200, headers: { etag: '"e"' } })
  })
  const cap = captureIo()
  const code = await runCli(['dispatch', 'upload', path, '--workspace', 'ws_1'], {
    io: cap.io, env: ENV, fetchImpl, sleep: noSleep,
    onInterrupt: (handler) => { interrupt = handler; listening = true; return () => { listening = false } },
  })
  assert.equal(code, EXIT_CODES.unexpected)
  assert.equal(JSON.parse(cap.out()).error.code, 'cancelled')
  assert.ok(calls.some((call) => call.url.endsWith('/uploads/up_4/abort')))
  assert.ok(!calls.some((call) => call.url.endsWith('/complete')), 'never completed')
  assert.equal(listening, false)
}))

test('Dispatch paging preserves the view and cursor, and refuses an unpaged response', async () => {
  const { fetchImpl, calls } = fakeFetch({
    [`GET ${WS}/items`]: () => json({ data: { items: [] }, nextCursor: 'next' }),
  })
  const cap = captureIo({ isTTY: true })
  const args = ['dispatch', 'list', '--workspace', 'ws_1', '--shared', '--limit', '5', '--cursor', 'prior']
  assert.equal(await runCli(args, { io: cap.io, env: ENV, fetchImpl }), EXIT_CODES.ok)
  assert.deepEqual(Object.fromEntries(new URL(calls[0].url).searchParams), { view: 'shared-with-me', limit: '5', cursor: 'prior' })
  assert.match(cap.out(), /Next page: postie dispatch list --shared .*--limit=5 --cursor=next/)
  const old = fakeFetch({ [`GET ${WS}/items`]: () => json({ data: { items: [] } }) })
  assert.equal(await runCli(args, { io: captureIo().io, env: ENV, fetchImpl: old.fetchImpl }), EXIT_CODES.invalidInput)
})

test('absolute paths use exact resolution for explicit pages, including names outside the legacy cap', async () => {
  const { fetchImpl, calls } = fakeFetch({
    [`GET ${WS}/resolve`]: () => json({ data: { id: 'nested', kind: 'folder' } }),
    [`GET ${WS}/items`]: () => json({ data: { items: [] }, nextCursor: null }),
  })
  const cap = captureIo()
  const args = ['--workspace', 'ws_1', '--space', 'design']
  const path = '/Reports/July & August'
  assert.equal(await runCli(['dispatch', 'resolve', path, ...args], { io: cap.io, env: ENV, fetchImpl }), 0)
  assert.equal(JSON.parse(cap.out()).data.id, 'nested')
  const page = captureIo()
  assert.equal(await runCli(['dispatch', 'list', '--folder', path, '--limit=10', ...args], { io: page.io, env: ENV, fetchImpl }), 0)
  assert.deepEqual(Object.fromEntries(new URL(calls[1].url).searchParams), { spaceId: 'design', path })
  assert.equal(new URL(calls[2].url).searchParams.get('folderId'), 'nested')
  assert.deepEqual(JSON.parse(page.out()).page, { nextCursor: null })
})

test('create-folder and abort-upload call the folder and abort endpoints; old names are refused', async () => {
  const { fetchImpl, calls } = fakeFetch({
    [`POST ${WS}/folders`]: () => json({ data: { id: 'fo_1', name: 'Reports' }, requestId: 'req_f' }),
    [`POST ${WS}/uploads/up_1/abort`]: () => json({ data: { aborted: true }, requestId: 'req_a' }),
  })
  const folder = captureIo()
  assert.equal(await runCli(['dispatch', 'create-folder', 'Reports', '--workspace', 'ws_1'], { io: folder.io, env: ENV, fetchImpl }), EXIT_CODES.ok, folder.out())
  assert.deepEqual(calls.at(-1)?.body, { name: 'Reports' })
  const abort = captureIo()
  assert.equal(await runCli(['dispatch', 'abort-upload', 'up_1', '--workspace', 'ws_1'], { io: abort.io, env: ENV, fetchImpl }), EXIT_CODES.ok, abort.out())
  assert.ok(calls.at(-1)?.url.endsWith(`${WS}/uploads/up_1/abort`))

  const before = calls.length
  for (const old of [['dispatch', 'mkdir', 'x'], ['dispatch', 'uploads', 'abort', 'up_1'], ['dispatch', 'share', 'list', 'it_1'], ['mail', 'messages', 'attachment', 'download', 'm', 'a']]) {
    const cap = captureIo()
    assert.equal(await runCli([...old, '--workspace', 'ws_1'], { io: cap.io, env: ENV, fetchImpl }), EXIT_CODES.invalidInput, old.join(' '))
    assert.match(JSON.parse(cap.out()).error.message, /^Unknown command/)
  }
  assert.equal(calls.length, before)
})
