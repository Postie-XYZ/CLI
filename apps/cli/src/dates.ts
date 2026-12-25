import { invalidInput } from '@postie-internal/cli-common/errors'

const DAY_WORDS: Record<string, number> = { yesterday: -1, today: 0, tomorrow: 1 }

const pad = (value: number, width: number) => String(value).padStart(width, '0')

/** A calendar date such as 2026-12-01, moved by whole days. */
function addDays(date: string, days: number): string {
  const day = new Date(`${date}T00:00:00Z`)
  day.setUTCDate(day.getUTCDate() + days)
  return day.toISOString().slice(0, 10)
}

/** A real date written as 2026-12-01. */
export function isDate(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && Number.isFinite(Date.parse(text)) && addDays(text, 0) === text
}

function dateOf(value: string, flagName: string, now: number): string {
  const word = value.trim().toLowerCase()
  if (Object.hasOwn(DAY_WORDS, word)) {
    const today = new Date(now)
    return addDays(`${pad(today.getFullYear(), 4)}-${pad(today.getMonth() + 1, 2)}-${pad(today.getDate(), 2)}`, DAY_WORDS[word])
  }
  if (isDate(word)) return word
  throw invalidInput(`--${flagName} must be today, tomorrow, yesterday or a date such as 2026-12-01 (got "${value}").`)
}

/** Most days the server lists events for at once. */
const EVENT_DAYS_MAX = 100

/**
 * The dates to ask the server for. People give the last day they want to see; the server wants the
 * day after it. Without dates this is the week starting today.
 */
export function eventRange(from: string | undefined, to: string | undefined, now: number): { from: string; to: string } {
  const first = dateOf(from ?? 'today', 'from', now)
  const last = to === undefined ? addDays(first, 6) : dateOf(to, 'to', now)
  if (last < first) throw invalidInput(`--to (${last}) must not be before --from (${first}).`)
  const end = addDays(last, 1)
  if (end > addDays(first, EVENT_DAYS_MAX)) throw invalidInput(`Choose dates that cover ${EVENT_DAYS_MAX} days or fewer.`)
  return { from: first, to: end }
}

/** Local midnight at the start of `today`, `yesterday` or a YYYY-MM-DD date, in epoch milliseconds. */
export function startOfDay(value: string, now: number): number {
  const word = value.trim().toLowerCase()
  if (word === 'today' || word === 'yesterday') {
    const day = new Date(now)
    day.setHours(0, 0, 0, 0)
    if (word === 'yesterday') day.setDate(day.getDate() - 1)
    return day.getTime()
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(word)
  if (match) {
    const [year, month, date] = match.slice(1).map(Number)
    const day = new Date(year, month - 1, date)
    if (day.getFullYear() === year && day.getMonth() === month - 1 && day.getDate() === date) return day.getTime()
  }
  throw invalidInput(`--since must be today, yesterday or a date such as 2026-12-01 (got "${value}").`)
}
