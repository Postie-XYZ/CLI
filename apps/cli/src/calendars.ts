// `postie mail calendars …`: every calendar the signed-in person sees. Calendars belong to a person,
// so these commands take no mailbox.
import { EXIT_CODES } from '@postie-internal/cli-common/errors'
import { writeSuccess } from '@postie-internal/cli-common/output'
import { flagOne, requirePositional } from './args.ts'
import { eventRange } from './dates.ts'
import { define, type CommandSpec } from './definition.ts'
import type { MailCommandContext } from './mail.ts'

export const CALENDAR_COMMANDS = {
  listCalendars: define({ command: 'mail calendars list', operationId: 'listCalendars', summary: 'List your calendars, and those shared with you or your groups.' }),
  listCalendarEvents: define({ command: 'mail calendars events list', operationId: 'listCalendarEvents', summary: 'List what is on between two dates, soonest first. Shows the next seven days by default.', optional: ['from', 'to', 'calendar'] }),
  getCalendarEvent: define({ command: 'mail calendars events get', operationId: 'getCalendarEvent', summary: 'Read one event, including guests and how it repeats.', args: ['eventId'], optional: ['original-start'] }),
} satisfies Record<string, CommandSpec>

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
  return null
}
