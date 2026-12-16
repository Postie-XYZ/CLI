import './isolate-home.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { runCli, type RunCliOptions } from '../src/commands.ts'
import { EXIT_CODES } from '@postie-internal/cli-common/errors'

const env = { POSTIE_TOKEN: 'fixture-key', POSTIE_WORKSPACE_ID: 'ws', POSTIE_API_URL: 'https://api.invalid' }
const mail = ['mail', 'messages', 'list', '--mailbox', 'mb', '--q', 'invoice', '--limit', '2']
const page = (ids: string[], nextCursor: string | null = null) => ({
  data: ids.map((id) => ({ id, subject: 'Subject ' + id, unread: null, from: { email: 'x@example.org' } })),
  nextCursor,
  requestId: 'req-' + ids[0],
})
async function invoke(args: string[], responses: unknown[], options: RunCliOptions = {}, tty = false) {
  let out = '',
    err = ''
  const calls: URL[] = []
  const code = await runCli(args, {
    env,
    sleep: async () => {},
    fetchImpl: async (input) => {
      calls.push(new URL(String(input)))
      const body = responses.shift()
      assert.ok(body, 'unexpected request')
      return body instanceof Response ? body : Response.json(body)
    },
    io: {
      isTTY: tty,
      stdout: (text) => {
        out += text
      },
      stderr: (text) => {
        err += text
      },
    },
    ...options,
  })
  return { code, calls, out, err, json: () => JSON.parse(out) }
}

test('projection preserves objects, nulls and metadata. Partial Mail resumes from the same search page', async () => {
  const args = [...mail, '--fields', 'from,unread', '--all', '--max-items', '3']
  const result = await invoke(args, [page(['a', 'b'], 'second'), page(['c', 'd'], 'third')])
  assert.equal(result.code, 0)
  assert.equal(result.calls.length, 2)
  assert.equal(result.json().requestId, 'req-c')
  assert.deepEqual(result.json().data, Array(3).fill({ from: { email: 'x@example.org' }, unread: null }))
  const { resume, nextCursor } = result.json().page
  assert.equal(nextCursor, undefined)
  assert.doesNotMatch(Buffer.from(resume, 'base64url').toString(), /invoice|fixture-key|Subject/)
  const continued = await invoke(
    [...mail, '--resume', resume, '--all', '--fields=id'],
    [page(['c', 'd'], 'third'), page(['e'])],
  )
  assert.deepEqual(continued.json().data, [{ id: 'd' }, { id: 'e' }])
  assert.deepEqual(
    continued.calls.map((url) => Object.fromEntries(url.searchParams)),
    [
      { q: 'invoice', limit: '2', cursor: 'second' },
      { q: 'invoice', limit: '2', cursor: 'third' },
    ],
  )
  assert.equal(continued.json().page.nextCursor, null)
  for (const args of [mail.map((a) => (a === 'invoice' ? 'other' : a)), mail.map((a) => (a === '2' ? '1' : a))]) {
    const wrong = await invoke([...args, '--resume', resume], [])
    assert.equal(wrong.code, EXIT_CODES.invalidInput)
    assert.equal(wrong.calls.length, 0)
  }
  const missing = await invoke([...mail, '--resume', resume], [page(['d'])])
  assert.match(missing.json().error.message, /disappeared/)
})

test('exact caps stop before fetching again. One page remains the default', async () => {
  for (const flags of [['--all', '--max-items=2'], ['--max-items=3'], []]) {
    const res = await invoke([...mail, ...flags], [page(['a', 'b'], 'more')])
    assert.equal(res.calls.length, 1)
    assert.deepEqual(res.json().page, { nextCursor: 'more' })
  }
  const result = await invoke([...mail, '--fields=subject'], [page(['a'])], {}, true)
  assert.match(result.out, /SUBJECT/)
  assert.doesNotMatch(result.out, /x@example|UNREAD/)
})

test('invalid fields, caps and incompatible formats fail before any lookup', async () => {
  for (const flags of [
    ['--fields=id,nope'],
    ['--fields=id,id'],
    ['--max-items=0'],
    ['--resume=xxx'],
    ['--json', '--jsonl'],
    ['--cursor=a', '--resume=b'],
  ]) {
    const result = await invoke([...mail, ...flags], [])
    assert.equal(result.code, 2)
    assert.equal(result.calls.length, 0)
  }
})

test('JSONL keeps completed rows on failure and never mixes errors into stdout', async () => {
  const args = [...mail, '--all', '--jsonl', '--fields=id']
  const result = await invoke(args, [
    page(['a', 'b'], 'more'),
    Response.json({ error: { code: 'forbidden', message: 'No access' } }, { status: 403 }),
  ])
  assert.equal(result.code, 4)
  assert.equal(result.out, '{"id":"a"}\n{"id":"b"}\n')
  assert.equal(JSON.parse(result.err).error.code, 'forbidden')
  assert.equal((await invoke(args, [page([])])).out, '')
  const loop = await invoke([...mail, '--all'], [page(['a'], 'x'), page(['b'], 'y'), page(['c'], 'x')])
  assert.equal(loop.code, 2)
  assert.equal(loop.json().data, undefined)
  assert.match(loop.json().error.message, /repeated/)
})

test('streaming waits for the writer and stops on Ctrl+C or a closed pipe', async () => {
  for (const broken of [true, false]) {
    let interrupt = () => {}
    let writes = 0,
      err = ''
    const result = await invoke([...mail, '--all', '--jsonl'], [page(['a', 'b'], 'more')], {
      onInterrupt: (handler) => {
        interrupt = handler
        return () => {}
      },
      io: {
        isTTY: false,
        stdout: () => {},
        stderr: (text) => {
          err += text
        },
        writeBytes: async () => {
          await Promise.resolve()
          writes++
          if (broken) throw new Error('EPIPE')
          interrupt()
        },
      },
    })
    assert.equal(result.calls.length, 1)
    assert.equal(writes, 1)
    assert.notEqual(result.code, 0)
    assert.match(JSON.parse(err).error.message, broken ? /EPIPE/ : /interrupted/)
  }
})

test('Dispatch projects nested items and preserves space metadata and missing optional fields', async () => {
  const args = ['dispatch', 'list', '--all', '--shared', '--fields=id,path']
  const data = (id: string) => ({ space: null, items: [{ id, kind: 'file' }] })
  const result = await invoke(args, [
    { data: data('a'), nextCursor: 'next' },
    { data: data('b'), nextCursor: null },
  ])
  assert.deepEqual(result.json().data, { space: null, items: [{ id: 'a' }, { id: 'b' }] })
  assert.deepEqual(Object.fromEntries(result.calls[1].searchParams), {
    view: 'shared-with-me',
    limit: '100',
    cursor: 'next',
  })
  assert.equal((await invoke(args, [{ data: data('a') }])).code, 2)
})

test('address selection accepts primary and alias, refuses ambiguity before mutations and keeps direct IDs direct', async () => {
  const box = { id: 'mb', address: 'hi@example.org', addresses: ['hi@example.org', 'alias@example.org'] }
  for (const address of ['HI@example.org', 'Alias@example.org']) {
    const result = await invoke(
      ['mail', 'messages', 'list', '--mailbox', address],
      [{ data: [box], nextCursor: null }, page([])],
    )
    assert.equal(result.code, 0)
    assert.deepEqual(
      result.calls.map((url) => url.pathname),
      ['/v1/workspaces/ws/mail/mailboxes', '/v1/workspaces/ws/mail/mailboxes/mb/messages'],
    )
  }
  for (const data of [[], [box, { ...box, id: 'mb2' }]]) {
    const result = await invoke(
      ['mail', 'actions', 'mark-all-read', '--mailbox', 'hi@example.org'],
      [{ data, nextCursor: null }],
    )
    assert.equal(result.code, 2)
    assert.equal(result.calls.length, 1)
  }
  const direct = await invoke(mail, [page([])])
  assert.equal(direct.calls.length, 1)
})

test('absolute paths select a space, allow folder shares and block folder downloads', async () => {
  const args = ['dispatch', 'share-links', 'create', '/Quarter 1/Report', '--access', 'anyone', '--space', 's']
  const folder = await invoke(['dispatch', 'download', '/Quarter 1'], [{ data: { kind: 'folder', id: 'f' } }])
  assert.equal(folder.code, 2)
  assert.equal(folder.calls.length, 1)
  const share = await invoke(args, [
    { data: { kind: 'folder', id: 'f' } },
    { data: { link: { id: 'link' }, url: 'https://example.invalid' } },
  ])
  assert.equal(share.code, 0)
  assert.match(share.calls[1].pathname, /items\/f\/share-links$/)
  const file = await invoke(args, [
    { data: { kind: 'file', id: 'x' } },
    { data: { link: { id: 'link' }, url: 'https://example.invalid' } },
  ])
  assert.equal(file.code, 0)
  assert.deepEqual(Object.fromEntries(file.calls[0].searchParams), { spaceId: 's', path: '/Quarter 1/Report' })
  assert.match(file.calls[1].pathname, /items\/x\/share-links$/)
  assert.equal((await invoke(['dispatch', 'trash', '/File'], [])).calls.length, 0)
})

test('an exact boundary after resuming retains the original Dispatch limit in the next command', async () => {
  const first = { data: { items: [{ id: 'one' }, { id: 'two' }] }, nextCursor: 'more' }
  const result = await invoke(['dispatch', 'list', '--limit=2', '--max-items=1'], [first])
  const resumed = await invoke(
    ['dispatch', 'list', '--resume', result.json().page.resume, '--fields=id'],
    [first],
    {},
    true,
  )
  assert.match(resumed.out, /--limit=2 .*--cursor=more/)
  assert.doesNotMatch(resumed.out, /--resume/)
  const wrong = await invoke(['dispatch', 'list', '--resume', result.json().page.resume], [first], {
    env: { ...env, POSTIE_TOKEN: 'different' },
  })
  assert.equal(wrong.code, 2)
  assert.equal(wrong.calls.length, 0)
})

test('a rate limit retries just the affected page. Aggregation fails cleanly at the row bound', async () => {
  const retry = Response.json({ error: { code: 'rate_limited', message: 'retry' } }, { status: 429 })
  const result = await invoke([...mail, '--all'], [page(['a'], 'p'), retry, page(['b'])])
  assert.deepEqual(
    result.calls.map((url) => url.searchParams.get('cursor')),
    [null, 'p', 'p'],
  )
  assert.equal(result.json().data.length, 2)
  const huge = await invoke(
    ['workspaces', 'list', '--all'],
    Array.from({ length: 101 }, (_, i) =>
      page(
        Array.from({ length: 100 }, (_, j) => String(i * 100 + j)),
        String(i + 1),
      ),
    ),
  )
  assert.equal(huge.code, 2)
  assert.match(huge.json().error.message, /jsonl/)
  assert.equal(huge.json().data, undefined)
})

test('--since follows pages and stops at the first message received before local midnight', async () => {
  const now = new Date(2026, 11, 16, 15, 30).getTime()
  const midnight = new Date(2026, 11, 16).getTime()
  const at = (id: string, receivedAt: number) => ({ id, subject: id, unread: false, from: { email: 'x@example.org' }, receivedAt })
  const base = ['mail', 'messages', 'list', '--mailbox', 'mb', '--limit', '2', '--fields', 'id']

  const today = await invoke([...base, '--since', 'today'], [
    { data: [at('a', now - 1000), at('b', midnight + 5)], nextCursor: 'p2', requestId: 'r1' },
    { data: [at('c', midnight), at('d', midnight - 1)], nextCursor: 'p3', requestId: 'r2' },
  ], { now: () => now })
  assert.equal(today.code, EXIT_CODES.ok, today.out)
  assert.deepEqual(today.json().data, [{ id: 'a' }, { id: 'b' }, { id: 'c' }])
  assert.equal(today.calls.length, 2, 'stops paging after reaching older mail')
  assert.equal(today.calls[1].searchParams.has('since'), false, 'the date is never sent to the server')
  assert.equal(today.json().page?.nextCursor ?? null, null)

  const yesterday = await invoke([...base, '--since', 'yesterday'], [
    { data: [at('a', midnight - 1), at('b', midnight - 86_400_001)], nextCursor: 'p2', requestId: 'r1' },
  ], { now: () => now })
  assert.deepEqual(yesterday.json().data, [{ id: 'a' }])

  const date = await invoke([...base, '--since', '2026-12-01'], [
    { data: [at('a', new Date(2026, 11, 1, 9).getTime()), at('b', new Date(2026, 10, 30, 23).getTime())], nextCursor: 'p2', requestId: 'r1' },
  ], { now: () => now })
  assert.deepEqual(date.json().data, [{ id: 'a' }])

  for (const bad of [['--since', 'tomorrow'], ['--since', '2026-02-30'], ['--since', 'today', '--cursor', 'c1']]) {
    const refused = await invoke([...base, ...bad], [], { now: () => now })
    assert.equal(refused.code, EXIT_CODES.invalidInput, bad.join(' '))
    assert.equal(refused.calls.length, 0)
  }
})
