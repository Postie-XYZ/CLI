import { invalidInput } from '@postie-internal/cli-common/errors'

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
