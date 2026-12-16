import './isolate-home.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ALL_COMMANDS, runCli, type RunCliOptions } from '../src/commands.ts'
import { candidates } from '../src/completion.ts'
import { suggestion } from '../src/definition.ts'
import { EXIT_CODES } from '@postie-internal/cli-common/errors'
import { terminalResult } from '@postie-internal/cli-common/terminal'

const env = { POSTIE_API_TOKEN: 'fixture', POSTIE_WORKSPACE_ID: 'ws1', POSTIE_API_URL: 'https://example.invalid' }
async function invoke(args: string[], options: RunCliOptions = {}, tty = false) {
  let out = ''
  let err = ''
  let calls = 0
  const code = await runCli(args, {
    env,
    fetchImpl: async () => {
      calls++
      throw new Error('unexpected HTTP')
    },
    ...options,
    io: {
      isTTY: tty,
      columns: 120,
      stdout: (text) => {
        out += text
      },
      stderr: (text) => {
        err += text
      },
      readStdin: async () => {
        calls++
        throw new Error('unexpected stdin')
      },
    },
  })
  return { code, out, err, calls }
}

test('offline discovery describes effects and permissions, and completion follows the same definitions', async () => {
  const result = await invoke(['--help'], { configPath: import.meta.filename })
  assert.equal(result.calls, 0)
  const commands: typeof ALL_COMMANDS = JSON.parse(result.out).data.commands
  const upload = commands.find((s) => s.command === 'dispatch upload')!
  assert.deepEqual(upload.permissions, ['dispatch:add'])
  assert.equal(upload.arguments[0].type, 'file')
  assert.equal(upload.mutates, true)
  assert.equal(commands.find((s) => s.command === 'mail messages batch-get')?.mutates, false)
  for (const spec of commands) {
    const path = spec.command.split(' ')
    assert.ok(candidates(path.slice(0, -1), commands).includes(path.at(-1)!))
    const flags = candidates(path, commands)
    for (const option of spec.options) {
      assert.ok(option.description, spec.command + ' ' + option.name)
      assert.ok(flags.includes('--' + option.name))
      if (option.choices.length)
        assert.deepEqual(candidates([...path, '--' + option.name], commands), option.choices)
    }
  }
  assert.ok(!candidates(['dispatch', 'list', '--trash'], commands).includes('--shared'))
  assert.ok(candidates(['mail', 'send', '--attach', 'a'], commands).includes('--attach'))
  assert.equal((await invoke(['completion', 'bash', '--json'])).code, EXIT_CODES.invalidInput)
})

test('reject mistakes before credentials, network or stdin and suggest only unambiguous choices', async () => {
  for (const args of [
    ['dispatch', 'spcaes'],
    ['dispatch', 'upload', 'file', '--folde', 'x'],
    ['mail', 'send', '--yes', '--mailbox', 'mb', '--from', 'a', '--body-file', '-', '--trash'],
    ['auth', 'import', '--token-stdin', '--profile', 'a', '--profile', 'b'],
    ['dispatch', 'share-links', 'create', 'id', '--access', 'password', '--password-stdin', '--days', 'abc'],
    ['dispatch', 'list', '--folder', '--trash'],
    ['mail', 'messages', 'get', 'x', 'y'],
    ['mail', 'messages', 'list', '--mailbox', 'mb', '--dry-run'],
    ['mail', 'messages', 'list', '--mailbox', 'mb', '--since', 'next-week'],
  ]) {
    const result = await invoke(args, { configPath: import.meta.filename }, true)
    assert.equal(result.code, EXIT_CODES.invalidInput, args.join(' '))
    assert.equal(result.calls, 0)
    assert.doesNotMatch(result.err, /profile file|profiles.json/)
    if (args.includes('spcaes')) assert.match(result.err, /"spaces".*dispatch --help/)
    if (args.includes('--folde')) assert.match(result.err, /"--folder"/)
  }
  assert.equal(suggestion('cat', ['bat', 'cot']), '')
})

test('terminal listings preserve filters, IDs and unknown read state without interpreting escape codes', async () => {
  const data = [
    { id: 'msg123', from: { email: 'a@example.com' }, subject: '\x1b[31mRésumé', unread: null, receivedAt: 0 },
  ]
  const args = ['mail', 'messages', 'list', '--mailbox=mb', '--q', "Pat's notes", '--cursor', 'before']
  const options = { fetchImpl: async () => Response.json({ data, nextCursor: 'after' }) }
  const human = await invoke(args, options, true)
  assert.match(human.out, /msg123 +— +a@example.com +Résumé/)
  assert.ok(!human.out.includes('\x1b'))
  assert.doesNotMatch(human.out, /before/)
  assert.match(human.out, /--mailbox=mb .*notes.*--cursor=after/)
  assert.match(terminalResult('mail messages list', data, 20), /ID: msg123\n/)
  assert.match(terminalResult('mail messages list', [], 20), /No results/)
  const machine = JSON.parse((await invoke(args, options)).out)
  assert.deepEqual(machine.data, data)
  assert.equal(machine.page.nextCursor, 'after')
  const body = terminalResult('mail messages get', { text: 'first\nsecond', html: '<b>hidden</b>' }, 20)
  assert.match(body, /first\nsecond/)
  assert.doesNotMatch(body, /hidden/)
})

const send = [
  'mail',
  'send',
  '--yes',
  '--mailbox',
  'mb',
  '--from',
  'me@example.com',
  '--to',
  'you@example.com',
  '--body-text=Hi',
]
test('lost send receipt exposes the exact submitted ID and never replays the POST or builds another draft', async () => {
  for (const attachment of [false, true]) {
    const paths: string[] = []
    let id = ''
    const args = attachment ? [...send, '--attach', import.meta.filename, '--operation-id', 'saved'] : send
    const result = await invoke(args, {
      fetchImpl: async (url, init) => {
        const path = new URL(String(url)).pathname
        paths.push(path)
        if (path.endsWith('/drafts')) return Response.json({ data: { id: 'draft', revision: 1 } })
        if (path.endsWith('/attachments')) return Response.json({ data: { id: 'file' } })
        id = JSON.parse(String(init?.body)).operationId
        throw new Error('connection lost')
      },
    })
    assert.equal(result.code, EXIT_CODES.unavailable)
    assert.equal(paths.length, attachment ? 3 : 1)
    assert.equal(paths.at(-1), '/v1/workspaces/ws1/mail/sends')
    const { error } = JSON.parse(result.out)
    assert.ok(id)
    assert.equal(error.operationId, id)
    assert.equal(error.outcome, 'unknown')
    assert.equal(error.retryable, false)
    const lookup = await invoke(['mail', 'deliveries', 'get', '--workspace=ws1', '--', id], {
      fetchImpl: async (url) => Response.json({ data: { path: String(url) } }),
    })
    assert.ok(JSON.parse(lookup.out).data.path.endsWith('/mail/sends/' + id))
  }
})

test('separate preparation failures and rejections from uncertain submissions', async () => {
  const rejected = await invoke(send, {
    fetchImpl: async () => Response.json({ error: { code: 'forbidden', message: 'Denied' } }, { status: 403 }),
  })
  assert.equal(rejected.code, EXIT_CODES.forbidden)
  assert.equal(JSON.parse(rejected.out).error.outcome, undefined)
  const missing = await invoke([...send, '--attach', '/no-such-file/postie.pdf'])
  assert.equal(missing.calls, 0)
  assert.equal(JSON.parse(missing.out).error.outcome, undefined)
  const broken = await invoke(
    [...send, '--operation-id', 'my-id'],
    { fetchImpl: async () => Response.json({}) },
    true,
  )
  assert.match(broken.err, /postie mail deliveries get --workspace=ws1 -- my-id/)
  assert.doesNotMatch(broken.err, /Try again/)
})
