import './isolate-home.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { statSync } from 'node:fs'
import { runCli, ALL_COMMANDS, type RunCliOptions } from '../src/commands.ts'
import { PostieHttpClient } from '@postie-internal/client/http'

const env = { POSTIE_TOKEN: 'SECRET', POSTIE_WORKSPACE_ID: 'ws', POSTIE_API_URL: 'https://example.invalid' }
const health = { status: 'ok' }
const me = {
  kind: 'user_key',
  permissions: ['mail:read', 'dispatch:read', 'dispatch:add'],
  workspaceId: 'ws',
  user: { email: 'SECRET' },
}
const box = { id: 'mb', addresses: ['me@example.org'], canSend: true }
const caps = { canWrite: true, canSend: true, mailboxes: [box] }
const base = '/v1/workspaces/ws'
const send = ['mail', 'send', '--mailbox', 'mb', '--from', 'me@example.org', '--to', 'you@example.org']
const upload = ['dispatch', 'upload', import.meta.filename, '--dry-run']
const share = ['dispatch', 'share-links', 'create', '/report', '--access', 'password', '--dry-run']
const target = { id: 'file', kind: 'file' }
const page = { space: { id: 's', role: 'editor' }, items: [] }
async function run(args: string[], replies: unknown[], options: RunCliOptions = {}, tty = false) {
  let text = '',
    stdin = 0,
    browser = 0
  const calls: { method: string; path: string; body?: unknown }[] = []
  const code = await runCli(args, {
    env,
    io: {
      isTTY: tty,
      stdout: (s) => {
        text += s
      },
      stderr: (s) => {
        text += s
      },
      readStdin: async () => {
        stdin++
        return 'SECRET'
      },
    },
    openBrowser: () => {
      browser++
    },
    fetchImpl: async (input, init) => {
      const url = new URL(String(input))
      calls.push({
        method: init!.method!,
        path: url.pathname + url.search,
        body: init?.body ? JSON.parse(String(init.body)) : undefined,
      })
      const reply = replies.shift()
      if (reply instanceof Error) throw reply
      if (reply instanceof Response) return reply
      return Response.json({ data: reply, nextCursor: null })
    },
    ...options,
  })
  assert.equal(stdin, 0)
  assert.equal(browser, 0)
  assert.doesNotMatch(text, /SECRET/)
  return { code, text, calls, json: () => JSON.parse(text), paths: calls.map((c) => c.method + ' ' + c.path) }
}

test('only supported operations advertise previews. An invalid dry run never reaches a write', async () => {
  assert.deepEqual(
    ALL_COMMANDS.filter((c) => c.supportsDryRun)
      .map((c) => c.command)
      .sort(),
    ['dispatch share-links create', 'dispatch upload', 'mail send'],
  )
  for (const args of [
    ['dispatch', 'trash', 'item', '--dry-run'],
    ['auth', 'logout', '--dry-run'],
    [...send, '--yes', '--dry-run=false'],
    [...send],
  ]) {
    const r = await run(args, [])
    assert.equal(r.code, 2)
    assert.equal(r.calls.length, 0)
  }
  const client = new PostieHttpClient({
    apiUrl: env.POSTIE_API_URL,
    token: 'fixture',
    preview: true,
    fetchImpl: async () => {
      throw Error('unexpected fetch')
    },
  })
  for (const path of ['/mail/sends', '/mail/drafts', '/dispatch/uploads', '/dispatch/items/id/share-links'])
    await assert.rejects(client.requestJson({ path: base + path, method: 'POST' }), /blocked/)
  for (const path of ['/dispatch/items', '/dispatch/spaces', '/dispatch/items/id/download'])
    await assert.rejects(client.requestJson({ path: base + path, method: 'GET' }), /blocked/)
})

test('send preview takes precedence over confirmation, skips stdin, and sends only addressing to rule preview', async () => {
  for (const extra of [[], ['--yes', '--immediate']]) {
    const r = await run(
      [
        ...send,
        ...extra,
        '--dry-run',
        '--attach',
        import.meta.filename,
        '--body-file',
        '-',
        '--body-html',
        'SECRET',
        '--subject',
        'Test',
      ],
      [caps, { headers: ['SECRET'], footers: [] }],
    )
    assert.equal(r.code, 0)
    assert.deepEqual(r.paths, ['GET ' + base + '/mail/capabilities', 'POST ' + base + '/mail/compose/preview'])
    assert.deepEqual(r.calls[1].body, {
      mailboxId: 'mb',
      fromAddress: 'me@example.org',
      to: 'you@example.org',
      cc: '',
      bcc: '',
    })
    const data = r.json().data
    assert.equal(data.dryRun, true)
    assert.deepEqual(data.checked.attachmentBytes, [statSync(import.meta.filename).size])
    assert.equal(data.checked.ruleBanners.headers, 1)
    assert.match(data.unknown.join(' '), /stdin/)
  }
  const empty = await run([...send, '--dry-run'], [caps, { headers: [], footers: [] }], {}, true)
  assert.match(empty.text, /UNKNOWN.*Rule evaluation/)
})

test('unreadable files and denied send access stop before preparing mail', async () => {
  const missing = await run([...send, '--dry-run', '--attach', '/SECRET/missing'], [])
  assert.equal(missing.code, 2)
  assert.equal(missing.calls.length, 0)
  const denied = await run([...send, '--dry-run'], [{ ...caps, canSend: false }])
  assert.equal(denied.code, 4)
  assert.ok(denied.json().data.blocked.length)
  assert.equal(denied.calls.length, 1)
})

test('upload checks folder access and conflicts without creating a session', async () => {
  const r = await run(
    [...upload, '--folder', '/Docs', '--name', 'Test.pdf'],
    [{ id: 'd', kind: 'folder' }, me, Response.json({ data: page, nextCursor: 'next' }), target],
  )
  assert.equal(r.code, 0)
  assert.equal(r.json().data.checked.likelyAction, 'replace')
  assert.deepEqual(r.paths, [
    'GET ' + base + '/dispatch/resolve?path=%2FDocs',
    'GET /v1/me',
    'GET ' + base + '/dispatch/items?folderId=d&limit=1',
    'GET ' + base + '/dispatch/resolve?path=%2FDocs%2FTest.pdf',
  ])
  const partial = await run([...upload, '--folder', 'id'], [me, Response.json({ data: page, nextCursor: 'more' })])
  assert.match(partial.json().data.unknown.join(' '), /conflict/)
  const denied = await run(upload, [me, { ...page, space: { role: 'viewer' } }])
  assert.equal(denied.code, 4)
  const stale = await run(
    [...upload, '--folder', '/Gone'],
    [Response.json({ error: { code: 'not_found', message: 'SECRET' } }, { status: 404 })],
  )
  assert.equal(stale.code, 5)
  assert.equal(stale.calls.length, 1)
})

test('share previews omit links and never consume passwords, enforce policy and expiry', async () => {
  for (const args of [share, [...share, '--password-stdin']]) {
    const r = await run(args, [target, { canCreate: true, maxLinkDays: 20, links: [{ url: 'SECRET' }] }])
    assert.equal(r.code, 0)
    assert.deepEqual(r.paths, [
      'GET ' + base + '/dispatch/resolve?path=%2Freport',
      'GET ' + base + '/dispatch/items/file/share-links',
    ])
    assert.match(r.json().data.unknown.join(' '), /Password/)
  }
  assert.equal((await run(share, [target, { canCreate: false, maxLinkDays: 20 }])).code, 4)
  assert.equal((await run(share, [target, { canCreate: true, maxLinkDays: 1 }])).code, 2)
})

test('doctor checks only selected products and avoids the provisioning listing', async () => {
  const r = await run(['doctor'], [health, { ...me, permissions: ['dispatch:read'] }, page])
  assert.equal(r.code, 0)
  assert.deepEqual(r.paths, ['GET /v1/health', 'GET /v1/me', 'GET ' + base + '/dispatch/items?limit=1'])
  assert.deepEqual(
    r.json().data.checks.map((c: { status: string }) => c.status),
    ['pass', 'pass', 'pass', 'pass', 'pass', 'warn', 'pass'],
  )
})
test('doctor redacts failures, skips dependencies and preserves the first error code', async () => {
  for (const [replies, code] of [
    [[new Error('SECRET')], 8],
    [[health, Response.json({ error: { code: 'unauthenticated', message: 'SECRET' } }, { status: 401 })], 3],
    [[health, { ...me, workspaceId: null }, [{ id: 'a' }, { id: 'b' }]], 2],
  ] as const) {
    const r = await run(['doctor'], [...replies], { env: { ...env, POSTIE_WORKSPACE_ID: '' } })
    assert.equal(r.code, code)
    assert.equal(r.calls.length, replies.length)
    assert.equal(r.json().data.checks.at(-1).status, 'skip')
  }
  const bad = await run(['doctor'], [], { configPath: import.meta.filename })
  assert.equal(bad.calls.length, 0)
  assert.equal(bad.json().data.checks[1].status, 'fail')
  assert.ok(!bad.text.includes(import.meta.filename))
  const none = await run(['doctor'], [health], { env: { POSTIE_API_URL: env.POSTIE_API_URL } })
  assert.equal(none.code, 3)
  assert.equal(none.calls.length, 1)
})

test('a real share resolves its target again and sends the same audience and expiry as preview', async () => {
  const args = [
    'dispatch',
    'share-links',
    'create',
    '/Team',
    '--access',
    'email',
    '--to',
    'A@example.org',
    '--days',
    '3',
  ]
  const dry = await run([...args, '--dry-run'], [target, { canCreate: true, maxLinkDays: 5 }])
  const actual = await run(args, [target, { link: { id: 'link' }, url: 'https://example.invalid' }])
  assert.equal(dry.code, 0)
  assert.equal(actual.code, 0)
  const { itemId, access, expiresInDays, recipients } = dry.json().data.checked
  assert.deepEqual(actual.paths, [
    'GET ' + base + '/dispatch/resolve?path=%2FTeam',
    'POST ' + base + '/dispatch/items/' + itemId + '/share-links',
  ])
  assert.deepEqual(actual.calls[1].body, { access, expiresInDays, recipients })
})

test('doctor distinguishes an outage from intentionally scoped access and reports only safe details', async () => {
  const r = await run(
    ['doctor'],
    [health, me, Response.json({ error: { code: 'unavailable', message: 'SECRET' } }, { status: 503 }), page],
  )
  assert.equal(r.code, 8)
  assert.deepEqual(
    r
      .json()
      .data.checks.slice(-2)
      .map((c: { status: string }) => c.status),
    ['fail', 'pass'],
  )
  assert.equal(r.json().error.retryable, true)
  const invalid = await run([...send.slice(0, -1), 'bad-address', '--dry-run'], [])
  assert.equal(invalid.code, 2)
  assert.equal(invalid.calls.length, 0)
})
