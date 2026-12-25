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
  const bodies: unknown[] = []
  const code = await runCli(args, {
    env,
    ...(options.now === undefined ? {} : { now: () => options.now! }),
    fetchImpl: async (input, init) => {
      const url = new URL(String(input))
      calls.push(url.pathname + url.search)
      if (init?.body) bodies.push(JSON.parse(String(init.body)))
      const body = responses.shift()
      assert.ok(body, 'unexpected request')
      return body instanceof Response ? body : Response.json(body)
    },
    io: { isTTY: options.tty ?? false, columns: 200, stdout: (text) => { out += text }, stderr: (text) => { err += text } },
  })
  return { code, calls, bodies, out, err }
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

const contacts = '/v1/workspaces/ws/mail/mailboxes/mb/contacts'
const contact = (verb: string, ...rest: string[]) => ['mail', 'contacts', verb, '--mailbox', 'mb', ...rest]
const saveEvent = (...rest: string[]) => ['mail', 'calendars', 'events', 'save', ...rest]
const deleteEvent = (...rest: string[]) => ['mail', 'calendars', 'events', 'delete', ...rest]
const event = (fields: object = {}) => ({
  data: { eventId: 'ev', calendarId: 'cal', revision: 4, allDay: false, start: '2026-12-01T09:30', end: '2026-12-01T10:15', timeZone: 'Europe/London', guests: [], invitedAs: null, repeat: null, ...fields },
})
const refused = (status: number, code: string, message: string) =>
  Response.json({ error: { code, message, docsUrl: 'https://api.invalid/docs' }, requestId: 'r' }, { status })

test('a new contact is sent with labels, custom fields and nothing that was not given', async () => {
  const result = await invoke(
    contact('save', '--first-name', 'Ann', '--email', 'ann@example.com (work)', '--email', 'ann@home.example', '--phone', '+44 (0)20 7946 0000 (mobile)', '--custom-field', 'Site=a=b'),
    [{ data: { id: 'c' } }],
  )
  assert.deepEqual(result.calls, [contacts])
  assert.deepEqual(result.bodies, [{
    firstName: 'Ann',
    emails: [{ email: 'ann@example.com', label: 'work' }, { email: 'ann@home.example', label: '' }],
    phones: [{ number: '+44 (0)20 7946 0000', label: 'mobile' }],
    customFields: [{ label: 'Site', value: 'a=b' }],
  }])
})

test('changing a contact sends only what was given, on the revision it read or was told', async () => {
  const read = await invoke(contact('save', '--id', 'c/1', '--company', '', '--tag', ''), [{ data: { id: 'c/1', revision: 7 } }, { data: { id: 'c/1' } }])
  assert.deepEqual(read.calls, [`${contacts}/c%2F1`, `${contacts}/c%2F1/update`])
  assert.deepEqual(read.bodies, [{ company: '', tags: [], revision: 7 }])

  const told = await invoke(contact('save', '--id', 'c', '--revision', '3', '--company', 'Acme'), [refused(409, 'conflict', 'This contact has changed.')])
  assert.deepEqual(told.calls, [`${contacts}/c/update`])
  assert.deepEqual(told.bodies, [{ company: 'Acme', revision: 3 }])
  assert.equal(told.code, EXIT_CODES.conflict)
})

test('edits that cannot work, and deletes nobody confirmed, are refused before any request', async () => {
  const timed = ['--calendar', 'cal', '--start', '2026-12-01T09:30', '--end', '2026-12-01T10:00', '--time-zone', 'Europe/London']
  for (const args of [
    contact('save'),
    contact('save', '--revision', '2', '--company', 'Acme'),
    contact('save', '--id', 'c'),
    contact('save', '--email', 'a@example.com', '--email', ''),
    contact('save', '--custom-field', 'Birthday'),
    contact('delete', 'c'),
    deleteEvent('ev'),
    deleteEvent('ev', '--yes', '--scope', 'following'),
    saveEvent('--title', 'Lunch'),
    saveEvent('--id', 'ev'),
    saveEvent(...timed, '--scope', 'all'),
    saveEvent(...timed, '--guest', 'ann@example.com'),
    saveEvent(...timed, '--guest', 'ann@example.com, bob@example.com', '--yes'),
    saveEvent('--calendar', 'cal', '--start', '2026-12-01', '--end', '2026-12-01T10:00'),
    saveEvent('--calendar', 'cal', '--start', '2026-02-30', '--end', '2026-03-01'),
    saveEvent('--calendar', 'cal', '--start', '2026-12-01T24:00', '--end', '2026-12-02T10:00'),
    saveEvent('--calendar', 'cal', '--start', '2026-12-01', '--end', '2026-12-01', '--time-zone', 'Europe/London'),
    // Guests and the pattern are the same on every date, so one date cannot have its own.
    saveEvent('--id', 'ev', '--original-start', '2026-12-01T09:30', '--scope', 'this', '--guest', 'ann@example.com', '--yes'),
    saveEvent('--id', 'ev', '--original-start', '2026-12-01T09:30', '--scope', 'this', '--repeat', 'daily'),
  ]) {
    const result = await invoke(args, [])
    assert.equal(result.code, EXIT_CODES.invalidInput, args.join(' ') + result.err)
    assert.equal(result.calls.length, 0, args.join(' '))
  }
})

async function inTimeZone<T>(zone: string, work: () => Promise<T>): Promise<T> {
  const before = process.env.TZ
  process.env.TZ = zone
  try {
    return await work()
  } finally {
    if (before === undefined) delete process.env.TZ
    else process.env.TZ = before
  }
}

test('a new event is all-day without times, and otherwise in a time zone', async () => {
  const day = await invoke(saveEvent('--calendar', 'cal', '--start', '2026-12-24', '--end', '2026-12-28', '--busy', 'no'), [event()])
  assert.deepEqual(day.calls, ['/v1/workspaces/ws/calendar-events'])
  assert.deepEqual(day.bodies, [{ calendarId: 'cal', busy: false, allDay: true, start: '2026-12-24', end: '2026-12-28' }])

  const timed = await inTimeZone('Asia/Bangkok', () => invoke(
    saveEvent('--calendar', 'cal', '--start', '2026-12-01T09:30', '--end', '2026-12-01T10:00', '--repeat', 'weekly', '--guest', 'Ann Lee <ann@example.com>', '--guest', 'bob@example.com', '--yes'),
    [event()],
  ))
  assert.deepEqual(timed.bodies, [{
    calendarId: 'cal', repeat: 'FREQ=WEEKLY', guests: [{ email: 'ann@example.com', name: 'Ann Lee' }, { email: 'bob@example.com', name: '' }],
    allDay: false, start: '2026-12-01T09:30', end: '2026-12-01T10:00', timeZone: 'Asia/Bangkok',
  }])

  // A server in UTC does not know where the person is, so 09:30 would land at the wrong hour.
  const lunch = saveEvent('--calendar', 'cal', '--start', '2026-12-01T09:30', '--end', '2026-12-01T10:00')
  const onServer = await inTimeZone('UTC', () => invoke(lunch, []))
  assert.equal(onServer.code, EXIT_CODES.invalidInput)
  assert.match(onServer.out, /--time-zone/)
  const chosen = await inTimeZone('UTC', () => invoke([...lunch, '--time-zone', 'UTC'], [event()]))
  assert.equal((chosen.bodies[0] as { timeZone: string }).timeZone, 'UTC')
})

test('moving only the start keeps the length and time zone of an event', async () => {
  const moved = await inTimeZone('UTC', () => invoke(saveEvent('--id', 'ev', '--start', '2026-12-31T23:30'), [event(), event()]))
  assert.deepEqual(moved.calls, ['/v1/workspaces/ws/calendar-events/ev', '/v1/workspaces/ws/calendar-events/ev/update'])
  assert.deepEqual(moved.bodies, [{ allDay: false, start: '2026-12-31T23:30', end: '2027-01-01T00:15', revision: 4 }])

  const halfConverted = await invoke(saveEvent('--id', 'ev', '--start', '2026-12-31'), [event()])
  assert.equal(halfConverted.code, EXIT_CODES.invalidInput)
  assert.equal(halfConverted.calls.length, 1)
})

test('a repeating event is changed or deleted only once the dates are chosen', async () => {
  const series = event({ repeat: 'FREQ=WEEKLY' })
  for (const args of [saveEvent('--id', 'ev', '--title', 'x'), deleteEvent('ev', '--yes')]) {
    const unclear = await invoke(args, [series])
    assert.equal(unclear.code, EXIT_CODES.invalidInput)
    assert.match(unclear.out, /--scope/)
    assert.equal(unclear.calls.length, 1)
  }
  const date = ['--original-start', '2026-12-08T09:30', '--scope', 'this']
  const one = await invoke(deleteEvent('ev', '--yes', ...date), [series, { data: { deleted: true } }])
  assert.deepEqual(one.calls, ['/v1/workspaces/ws/calendar-events/ev?originalStart=2026-12-08T09%3A30', '/v1/workspaces/ws/calendar-events/ev/delete'])
  assert.deepEqual(one.bodies, [{ revision: 4, originalStart: '2026-12-08T09:30', scope: 'this' }])

  // The server would decline every date of an invitation for "following".
  const invitation = event({ repeat: 'FREQ=WEEKLY', invitedAs: 'me@example.com' })
  const declined = await invoke(deleteEvent('ev', '--yes', '--original-start', '2026-12-08T09:30', '--scope', 'following'), [invitation])
  assert.equal(declined.code, EXIT_CODES.invalidInput)
  assert.equal(declined.calls.length, 1)
})

test('guests are only emailed about a change after --yes', async () => {
  const withGuest = event({ guests: [{ email: 'ann@example.com', name: '', answer: 'yes' }] })
  const asked = await invoke(saveEvent('--id', 'ev', '--title', 'x'), [withGuest])
  assert.equal(JSON.parse(asked.out).error.code, 'confirmation_required')
  assert.equal(asked.calls.length, 1)
  // Removing the last guest emails them too.
  assert.equal((await invoke(saveEvent('--id', 'ev', '--guest', ''), [withGuest])).calls.length, 1)
  const confirmed = await invoke(saveEvent('--id', 'ev', '--guest', '', '--yes'), [withGuest, event()])
  assert.deepEqual(confirmed.bodies, [{ guests: [], revision: 4 }])
})

test('a view-only calendar is refused in plain words', async () => {
  const denied = () => refused(403, 'forbidden', 'Calendar access denied')
  const attempts = [
    await invoke(saveEvent('--calendar', 'cal', '--start', '2026-12-01', '--end', '2026-12-01'), [denied()]),
    await invoke(saveEvent('--id', 'ev', '--title', 'x'), [event(), denied()]),
    await invoke(deleteEvent('ev', '--yes'), [event(), denied()]),
  ]
  for (const result of attempts) {
    assert.equal(result.code, EXIT_CODES.forbidden)
    assert.match(result.out, /only view this calendar/)
  }
})

test('a create that may have worked is not offered as a safe retry', async () => {
  const lost = await invoke(saveEvent('--calendar', 'cal', '--start', '2026-12-01', '--end', '2026-12-01'), [refused(503, 'unavailable', 'No answer in time.')])
  const { error } = JSON.parse(lost.out)
  assert.equal(error.retryable, false)
  assert.match(error.message, /may have been saved/)
})
