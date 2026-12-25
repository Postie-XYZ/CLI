// What people type to change a contact or an event, checked and turned into what the server expects.
import { CliError, invalidInput } from '@postie-internal/cli-common/errors'
import type { PostieHttpClient } from '@postie-internal/client/http'
import { flagAll, flagOne, type ParsedArgs } from './args.ts'
import { isDate } from './dates.ts'

/** The flags that were given. Fields left out stay as they are. */
function given<T extends object>(fields: T): Partial<T> {
  return Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined)) as Partial<T>
}

/** A repeatable flag as a list. One empty value clears the list. */
function listFlag<T>(parsed: ParsedArgs, name: string, read: (value: string) => T): T[] | undefined {
  const values = flagAll(parsed, name).map((value) => value.trim())
  if (!values.length) return undefined
  if (values.length === 1 && !values[0]) return []
  if (values.includes('')) throw invalidInput(`--${name} must not be empty. To clear the whole list, pass only --${name} "".`)
  return values.map(read)
}

/** "ann@example.com (work)", the way lists show it. */
function labelled(value: string): { value: string; label: string } {
  const match = /^(.*\S)\s+\(([^()]+)\)$/.exec(value)
  return match ? { value: match[1], label: match[2].trim() } : { value, label: '' }
}

export function contactFields(parsed: ParsedArgs) {
  return given({
    firstName: flagOne(parsed, 'first-name'),
    lastName: flagOne(parsed, 'last-name'),
    company: flagOne(parsed, 'company'),
    notes: flagOne(parsed, 'notes'),
    tags: listFlag(parsed, 'tag', (tag) => tag),
    emails: listFlag(parsed, 'email', (text) => {
      const { value, label } = labelled(text)
      return { email: value, label }
    }),
    phones: listFlag(parsed, 'phone', (text) => {
      const { value, label } = labelled(text)
      return { number: value, label }
    }),
    customFields: listFlag(parsed, 'custom-field', (text) => {
      const split = text.indexOf('=')
      if (split < 1) throw invalidInput(`--custom-field must look like "Birthday=1 May" (got "${text}").`)
      return { label: text.slice(0, split).trim(), value: text.slice(split + 1).trim() }
    }),
  })
}

export interface EventTimes {
  allDay: boolean
  start: string
  end: string
}

const yesNo = (parsed: ParsedArgs, name: string) => {
  const value = flagOne(parsed, name)
  return value === undefined ? undefined : value === 'yes'
}

function repeatRule(value: string | undefined): string | null | undefined {
  if (value === undefined) return undefined
  if (/^(none|)$/i.test(value.trim())) return null
  return /^(daily|weekly|monthly|yearly)$/i.test(value.trim()) ? `FREQ=${value.trim().toUpperCase()}` : value.trim()
}

/** Everything about an event except when it is. */
export function eventFields(parsed: ParsedArgs) {
  return given({
    calendarId: flagOne(parsed, 'calendar'),
    title: flagOne(parsed, 'title'),
    location: flagOne(parsed, 'location'),
    videoLink: flagOne(parsed, 'video-link'),
    notes: flagOne(parsed, 'notes'),
    busy: yesNo(parsed, 'busy'),
    private: yesNo(parsed, 'private'),
    repeat: repeatRule(flagOne(parsed, 'repeat')),
    guests: listFlag(parsed, 'guest', (text) => {
      const match = /^(.*?)\s*<([^<>]+)>$/.exec(text)
      const guest = match ? { email: match[2].trim(), name: match[1].replace(/^"(.*)"$/, '$1') } : { email: text, name: '' }
      if (!/^[^\s@]+@[^\s@]+$/.test(guest.email))
        throw invalidInput(`--guest must be one address, such as ann@example.com or "Ann <ann@example.com>" (got "${text}").`)
      return guest
    }),
  })
}

/** Moves a date, or a date and time, by as much as `from` is from `to`. */
function shift(value: string, from: string, to: string): string {
  const at = (text: string) => Date.parse(text.length === 10 ? `${text}T00:00Z` : `${text}Z`)
  return new Date(at(value) + at(to) - at(from)).toISOString().slice(0, value.length)
}

/** Servers and containers run in UTC, which says nothing about where the person is. */
function localTimeZone(): string {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone
  if (!zone || /^(Etc\/)?(UTC|GMT|UCT|Universal|Zulu)$/.test(zone))
    throw invalidInput('This computer is set to UTC, so say which time zone you mean, such as --time-zone Europe/London (or --time-zone UTC).')
  return zone
}

/**
 * When the event is. A date alone, such as 2026-12-01, means all day. Moving only the start of an
 * event keeps its length. `current` is the event being changed, empty until it has been read.
 */
export function eventTimes(parsed: ParsedArgs, current?: Partial<EventTimes>) {
  const [start, end] = ['start', 'end'].map((name) => {
    const value = flagOne(parsed, name)?.trim()
    if (value !== undefined && !(isDate(value.slice(0, 10)) && /^(T([01]\d|2[0-3]):[0-5]\d)?$/.test(value.slice(10))))
      throw invalidInput(`--${name} must be a date and time such as 2026-12-01T09:30, or a date alone for an all-day event (got "${value}").`)
    return value
  })
  const timeZone = flagOne(parsed, 'time-zone')
  const typed = start ?? end
  if (start && end && (start.length === 10) !== (end.length === 10))
    throw invalidInput('Give both --start and --end a time, or neither for an all-day event.')
  const allDay = typed ? typed.length === 10 : current?.allDay
  if (timeZone !== undefined && allDay) throw invalidInput('An all-day event has no time zone. Remove --time-zone.')
  if (!typed) return given({ timeZone })
  if (current?.allDay !== undefined && allDay !== current.allDay && !(start && end))
    throw invalidInput(`This is ${current.allDay ? 'an all-day' : 'a timed'} event. Give both --start and --end to make it ${allDay ? 'all-day' : 'timed'}.`)
  const newlyTimed = !allDay && (!current || current.allDay === true)
  return given({
    allDay,
    start,
    end: end ?? (current?.start && current.end && start ? shift(current.end, current.start, start) : undefined),
    timeZone: timeZone ?? (newlyTimed ? localTimeZone() : undefined),
  })
}

const isGiven = (parsed: ParsedArgs) => (name: string) => parsed.flags.has(name) || parsed.booleans.has(name)

function checkScope(parsed: ParsedArgs) {
  const scope = flagOne(parsed, 'scope')
  if (scope && scope !== 'all' && !flagOne(parsed, 'original-start'))
    throw invalidInput(`--scope ${scope} needs --original-start, to say which date. Copy it from "postie mail calendars events list".`)
}

/** Refuses what can never work before anything is sent. */
export function checkEdit(command: string, parsed: ParsedArgs): void {
  const has = isGiven(parsed)
  const updating = Boolean(flagOne(parsed, 'id'))
  if (command === 'mail calendars events delete') return checkScope(parsed)
  const onlyForUpdates = ['id', 'revision', 'original-start', 'scope', 'drop-changes'].find(has)
  if (onlyForUpdates && !updating) throw invalidInput(`--${onlyForUpdates} is for changing something already saved. Pass its ID with --id.`)
  if (command === 'mail contacts save') {
    if (!Object.keys(contactFields(parsed)).length)
      throw invalidInput(updating ? 'Nothing to change. Pass at least one field, such as --company.' : 'Pass at least a name, company, email or phone.')
    return
  }
  if (updating) {
    const fields = { ...eventFields(parsed), ...eventTimes(parsed, {}) }
    if (!Object.keys(fields).length) throw invalidInput('Nothing to change. Pass at least one field, such as --title.')
    checkScope(parsed)
    const forEveryDate = ['calendar', 'repeat', 'guest'].find(has)
    if (forEveryDate && flagOne(parsed, 'scope') === 'this')
      throw invalidInput(`--${forEveryDate} cannot differ on one date of a repeating event. Use --scope following or --scope all.`)
    return
  }
  for (const name of ['calendar', 'start', 'end']) if (!flagOne(parsed, name)) throw invalidInput(`A new event needs --${name}.`)
  eventFields(parsed)
  eventTimes(parsed)
}

/** Saves something new. The server cannot tell a second try from a second one, so never suggest a blind retry. */
export async function createOnce(client: PostieHttpClient, path: string, body: object, lookup: string) {
  return client.requestJson({ method: 'POST', path, body }).catch((error: unknown) => {
    if (!(error instanceof CliError) || error.code !== 'unavailable') throw error
    throw new CliError({
      code: error.code, exitCode: error.exitCode, status: error.status, requestId: error.requestId, retryable: false,
      message: `${error.message} It may have been saved. Check with "${lookup}" before trying again.`,
    })
  })
}
