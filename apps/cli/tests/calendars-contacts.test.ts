import './isolate-home.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { EXIT_CODES } from '@postie-internal/cli-common/errors'
import { runCli } from '../src/commands.ts'
import { eventRange } from '../src/dates.ts'

const env = { POSTIE_TOKEN: 'fixture-key', POSTIE_WORKSPACE_ID: 'ws', POSTIE_API_URL: 'https://api.invalid' }

async function invoke(args: string[], responses: unknown[], options: { tty?: boolean; now?: number } = {}) {
  let out = ''
  let err = ''
  const calls: string[] = []
  const code = await runCli(args, {
    env,
    ...(options.now === undefined ? {} : { now: () => options.now! }),
    fetchImpl: async (input) => {
      const url = new URL(String(input))
      calls.push(url.pathname + url.search)
      const body = responses.shift()
      assert.ok(body, 'unexpected request')
      return body instanceof Response ? body : Response.json(body)
    },
    io: { isTTY: options.tty ?? false, columns: 200, stdout: (text) => { out += text }, stderr: (text) => { err += text } },
  })
  return { code, calls, out, err }
}

const events = ['mail', 'calendars', 'events', 'list']

test('event dates include the last day, while the server is asked for the day after it', async () => {
  const noon = new Date(2026, 11, 30, 12).getTime()
  const week = await invoke(events, [{ data: [], requestId: 'r' }], { now: noon })
  assert.deepEqual(week.calls, ['/v1/workspaces/ws/calendar-events?from=2026-12-30&to=2027-01-06'])

  const oneDay = await invoke([...events, '--from', '2028-02-29', '--to', '2028-02-29', '--calendar', 'cal_1'], [{ data: [] }])
  assert.deepEqual(oneDay.calls, ['/v1/workspaces/ws/calendar-events?from=2028-02-29&to=2028-03-01&calendarId=cal_1'])

  // Just before and after local midnight, today is the local day.
  assert.equal(eventRange('today', undefined, new Date(2026, 5, 1, 23, 59).getTime()).from, '2026-06-01')
  assert.equal(eventRange('today', undefined, new Date(2026, 5, 2, 0, 1).getTime()).from, '2026-06-02')
})

test('impossible event dates are refused before any request', async () => {
  for (const flags of [
    ['--from', '2026-02-30'],
    ['--to', 'next week'],
    ['--from', '2026-12-02', '--to', '2026-12-01'],
    ['--from', '2026-01-01', '--to', '2026-04-11'], // 101 days
  ]) {
    const result = await invoke([...events, ...flags], [])
    assert.equal(result.code, EXIT_CODES.invalidInput, flags.join(' '))
    assert.equal(result.calls.length, 0)
  }
  assert.deepEqual(eventRange('2026-01-01', '2026-04-10', 0), { from: '2026-01-01', to: '2026-04-11' })
})

test('one date of a repeating event is asked for by its original start', async () => {
  const get = ['mail', 'calendars', 'events', 'get', 'ev/1']
  const first = await invoke(get, [{ data: { eventId: 'ev/1' } }])
  assert.deepEqual(first.calls, ['/v1/workspaces/ws/calendar-events/ev%2F1'])
  const dated = await invoke([...get, '--original-start', '2026-12-07T09:30'], [{ data: { eventId: 'ev/1' } }])
  assert.deepEqual(dated.calls, ['/v1/workspaces/ws/calendar-events/ev%2F1?originalStart=2026-12-07T09%3A30'])
})

test('contacts are read from the mailbox found by address, following pages', async () => {
  const mailboxes = { data: [{ id: 'mb_1', address: 'me@example.com', addresses: [] }], nextCursor: null }
  const contact = (id: string) => ({ id, name: 'Ann', company: '', emails: [{ email: 'ann@example.com', label: 'work' }], phones: [{ number: '123', label: '' }] })
  const list = await invoke(
    ['mail', 'contacts', 'list', '--mailbox', 'me@example.com', '--all'],
    [mailboxes, { data: [contact('a')], nextCursor: 'more' }, { data: [contact('b')], nextCursor: null }],
    { tty: true },
  )
  assert.deepEqual(list.calls, [
    '/v1/workspaces/ws/mail/mailboxes',
    '/v1/workspaces/ws/mail/mailboxes/mb_1/contacts',
    '/v1/workspaces/ws/mail/mailboxes/mb_1/contacts?cursor=more',
  ])
  assert.match(list.out, /a +Ann +— +ann@example\.com \(work\) +123\n/)

  const one = await invoke(['mail', 'contacts', 'get', 'c_1', '--mailbox', 'mb_1'], [{ data: contact('c_1') }])
  assert.deepEqual(one.calls, ['/v1/workspaces/ws/mail/mailboxes/mb_1/contacts/c_1'])
})

test('a key without calendar access is told which permission is missing', async () => {
  const refusal = { error: { code: 'forbidden', message: 'This credential does not have `calendar:read`.', docsUrl: 'https://api.invalid/docs' }, requestId: 'r' }
  const result = await invoke(['mail', 'calendars', 'list'], [Response.json(refusal, { status: 403 })], { tty: true })
  assert.equal(result.code, EXIT_CODES.forbidden)
  assert.match(result.err, /calendar:read/)
})
