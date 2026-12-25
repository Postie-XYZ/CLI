import { stripVTControlCharacters } from 'node:util'

export function clean(text: string): string {
  return stripVTControlCharacters(text).replace(/[\p{Cc}\p{Bidi_Control}]/gu, (c) => (c === '\n' ? c : ' '))
}

export function quote(value: string): string {
  return /^[a-zA-Z0-9_@./:-]+$/.test(value) ? value : "'" + value.replaceAll("'", "'\\''") + "'"
}

type Row = Record<string, unknown>
const fields: Record<string, string[]> = {
  'workspaces list': ['id', 'name', 'role', 'access'],
  'mail mailboxes list': ['id', 'name', 'address', 'kind'],
  'mail messages batch-get': ['messageId', 'status', 'sizeBytes'],
  'mail messages list': ['id', 'unread', 'from', 'subject', 'receivedAt'],
  'mail drafts list': ['id', 'revision', 'to', 'subject', 'updatedAt'],
  'mail outbox list': ['id', 'status', 'to', 'subject', 'errorMessage'],
  'dispatch share-links list': ['id', 'access', 'status', 'expiresAt', 'revokedAt'],
  'mail labels list': ['id', 'name'],
  'mail recipients list': ['email', 'name'],
  'mail contacts list': ['id', 'name', 'company', 'emails', 'phones'],
  'mail calendars list': ['id', 'name', 'source', 'canEdit'],
  'mail calendars events list': ['eventId', 'title', 'start', 'end', 'timeZone', 'location', 'originalStart'],
}

const yesNo = new Set(['unread', 'canEdit', 'canInvite', 'isDefault', 'allDay', 'busy', 'private'])

function label(key: string): string {
  if (key === 'id') return 'ID'
  return key.replace(/[A-Z]/g, (c) => ' ' + c.toLowerCase()).replace(/^./, (c) => c.toUpperCase())
}

function display(key: string, value: unknown): string {
  if (value == null) return '—'
  if (yesNo.has(key)) return value ? 'yes' : 'no'
  if (typeof value === 'number' && key.endsWith('At') && Number.isFinite(new Date(value).getTime())) {
    return new Date(value).toISOString().slice(0, 16).replace('T', ' ') + ' UTC'
  }
  if (Array.isArray(value)) return value.map((item) => display(key, item)).join(', ') || '—'
  if (typeof value === 'object') {
    const row = value as Row
    if (key === 'from' && row.email) return display('', row.email)
    // A contact's addresses and numbers, such as "a@example.com (work)".
    if (key === 'emails' || key === 'phones')
      return display('', row.email ?? row.number) + (row.label ? ` (${display('', row.label)})` : '')
    return Object.entries(row)
      .map(([k, v]) => label(k) + ': ' + display(k, v))
      .join(' · ')
  }
  return clean(String(value)).replaceAll('\n', ' ') || '—'
}

function details(row: Row): string {
  return (
    Object.entries(row)
      .filter(([key]) => !['html', 'bodyHtml'].includes(key))
      .map(([key, value]) => label(key) + ': ' + display(key, value))
      .join('\n') || 'Done.'
  )
}

export function terminalResult(command: string, data: unknown, width: number, selected?: string[]): string {
  if (!data || typeof data !== 'object') return display('', data)
  if (!Array.isArray(data)) {
    const row = data as Row
    if (command === 'dispatch share-links list' && Array.isArray(row.links)) {
      return [details({ canCreate: row.canCreate, maxLinkDays: row.maxLinkDays }), terminalResult(command, row.links, width)].join('\n\n')
    }
    if (command === 'mail messages get') {
      const header = ['id', 'from', 'recipients', 'subject', 'receivedAt', 'warnings', 'attachments']
        .filter((key) => row[key] != null && (!Array.isArray(row[key]) || row[key].length))
        .map((key) => label(key) + ': ' + display(key, row[key]))
      return [
        ...header,
        '',
        row.text ? clean(String(row.text)) : 'No plain text body. Use --json for the full message.',
      ].join('\n')
    }
    return details(row)
  }
  if (!data.length) return 'No results.'
  const keys = selected ?? fields[command]
  if (!keys)
    return data.map((row) => (typeof row === 'object' && row ? details(row) : display('', row))).join('\n\n')
  const rows = data.map((row) => keys.map((key) => display(key, row[key])))
  const headers = keys.map((key) => label(key).toUpperCase())
  const sizes = headers.map((title, i) => rows.reduce((size, row) => Math.max(size, row[i].length), title.length))
  if (sizes.reduce((sum, size) => sum + size + 2, 0) > width) {
    return rows.map((row) => row.map((cell, i) => label(keys[i]) + ': ' + cell).join('\n')).join('\n\n')
  }
  return [headers, ...rows]
    .map((row) =>
      row
        .map((cell, i) => cell.padEnd(sizes[i]))
        .join('  ')
        .trimEnd(),
    )
    .join('\n')
}
