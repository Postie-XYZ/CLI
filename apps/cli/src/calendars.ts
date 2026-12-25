// `postie mail calendars …`: every calendar the signed-in person sees. Calendars belong to a person,
// so these commands take no mailbox.
import { CliError, EXIT_CODES, invalidInput } from '@postie-internal/cli-common/errors'
import { writeSuccess } from '@postie-internal/cli-common/output'
import { flagInt, flagOne, requirePositional } from './args.ts'
import { eventRange } from './dates.ts'
import { define, type CommandSpec } from './definition.ts'
import { createOnce, eventFields, eventTimes, type EventTimes } from './edits.ts'
import type { MailCommandContext } from './mail.ts'

const saveEvent = { command: 'mail calendars events save', summary: 'Create an event, or change one with --id. Guests are emailed, so events with guests need --yes.', optional: ['id', 'revision', 'original-start', 'scope', 'calendar', 'title', 'start', 'end', 'time-zone', 'repeat', 'guest', 'location', 'video-link', 'notes', 'busy', 'private', 'drop-changes', 'yes'] }

/** `save` creates or updates. */
export const CALENDAR_MULTI_OPERATION_COMMANDS: readonly string[] = [saveEvent.command]

export const CALENDAR_COMMANDS = {
  listCalendars: define({ command: 'mail calendars list', operationId: 'listCalendars', summary: 'List your calendars, and those shared with you or your groups.' }),
  listCalendarEvents: define({ command: 'mail calendars events list', operationId: 'listCalendarEvents', summary: 'List what is on between two dates, soonest first. Shows the next seven days by default.', optional: ['from', 'to', 'calendar'] }),
  getCalendarEvent: define({ command: 'mail calendars events get', operationId: 'getCalendarEvent', summary: 'Read one event, including guests and how it repeats.', args: ['eventId'], optional: ['original-start'] }),
  createCalendarEvent: define({ ...saveEvent, operationId: 'createCalendarEvent' }),
  updateCalendarEvent: define({ ...saveEvent, operationId: 'updateCalendarEvent' }),
  deleteCalendarEvent: define({ command: 'mail calendars events delete', operationId: 'deleteCalendarEvent', summary: 'Delete an event and email its guests that it is cancelled. On an invitation from someone else, answers No.', args: ['eventId'], required: ['yes'], optional: ['revision', 'original-start', 'scope'] }),
} satisfies Record<string, CommandSpec>

interface SavedEvent extends EventTimes {
  revision: number
  repeat: string | null
  guests: unknown[]
  invitedAs: string | null
}

/** The server's refusals, in the words of this CLI. */
function explained(error: unknown): never {
  if (error instanceof CliError) {
    if (error.message === 'Calendar access denied')
      error.message = 'You can only view this calendar, so you cannot add, change or delete its events.'
    error.message = error.message.replace('Send `dropChanges` to agree.', 'Pass --drop-changes to agree.')
  }
  throw error
}

export async function runCalendarCommand({ client, io, mode, wsPath, parsed, now }: MailCommandContext): Promise<number | null> {
  const [, , group, verb] = parsed.positionals

  if (group === 'list') {
    const res = await client.requestJson({ method: 'GET', path: await wsPath('/calendars') })
    writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
    return EXIT_CODES.ok
  }
  if (group === 'events' && verb === 'list') {
    const res = await client.requestJson({
      method: 'GET',
      path: await wsPath('/calendar-events'),
      query: { ...eventRange(flagOne(parsed, 'from'), flagOne(parsed, 'to'), now()), calendarId: flagOne(parsed, 'calendar') },
    })
    writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
    return EXIT_CODES.ok
  }
  if (group === 'events' && verb === 'get') {
    const eventId = requirePositional(parsed.positionals, 4, 'eventId')
    const res = await client.requestJson({
      method: 'GET',
      path: await wsPath(`/calendar-events/${encodeURIComponent(eventId)}`),
      query: { originalStart: flagOne(parsed, 'original-start') },
    })
    writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
    return EXIT_CODES.ok
  }
  if (group === 'events' && (verb === 'save' || verb === 'delete')) {
    const eventId = verb === 'save' ? flagOne(parsed, 'id') : requirePositional(parsed.positionals, 4, 'eventId')
    const originalStart = flagOne(parsed, 'original-start'), scope = flagOne(parsed, 'scope')
    const fields = verb === 'save' ? eventFields(parsed) : {}
    const confirmGuests = () => {
      if (!parsed.booleans.has('yes')) throw invalidInput('Saving this event emails its guests. Pass --yes to go ahead.', 'confirmation_required')
    }

    if (!eventId) {
      if (fields.guests?.length) confirmGuests()
      const res = await createOnce(client, await wsPath('/calendar-events'), { ...fields, ...eventTimes(parsed) }, 'postie mail calendars events list').catch(explained)
      writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
      return EXIT_CODES.ok
    }

    // Read it first: whether it repeats and who is invited decide what must be confirmed.
    const path = await wsPath(`/calendar-events/${encodeURIComponent(eventId)}`)
    const { data: current } = await client.requestJson<SavedEvent>({ method: 'GET', path, query: { originalStart } })
    if (current.repeat && !scope)
      throw invalidInput('This event repeats. Pass --scope all, or --original-start with --scope this (one date) or --scope following (that date and later).')
    const target = { revision: flagInt(parsed, 'revision') ?? current.revision, originalStart, scope }

    if (verb === 'save') {
      const changes = { ...fields, ...eventTimes(parsed, current) }
      // Someone else's event is refused by the server, so there is nobody to email.
      if (!current.invitedAs && (current.guests.length || fields.guests?.length)) confirmGuests()
      const body = { ...changes, ...target, ...(parsed.booleans.has('drop-changes') ? { dropChanges: true } : {}) }
      const res = await client.requestJson({ method: 'POST', path: `${path}/update`, body }).catch(explained)
      writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
      return EXIT_CODES.ok
    }
    // The server would answer No for every date.
    if (current.invitedAs && current.repeat && scope === 'following')
      throw invalidInput('An invitation can be declined for one date (--scope this) or for all of them (--scope all).')
    const res = await client.requestJson({ method: 'POST', path: `${path}/delete`, body: target }).catch(explained)
    writeSuccess(io, mode, {
      data: res.data,
      requestId: res.requestId,
      human: () => current.invitedAs ? 'Answered No to the invitation.' : 'Event deleted.',
    })
    return EXIT_CODES.ok
  }
  return null
}
