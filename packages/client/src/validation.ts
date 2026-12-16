import { API_ERROR_CODES, type ApiErrorCode } from './generated/contract.ts'

export const DISPATCH_MAX_FILE_BYTES = 50 * 1024 * 1024 * 1024 // 50 GiB
export const DISPATCH_SHARE_MAX_RECIPIENTS = 20

const API_ERROR_CODE_SET = new Set<string>(API_ERROR_CODES)
const RECIPIENT_ADDRESS_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const SHARE_EMAIL_PATTERN = /^[^\s@<>()",;:\\[\]]+@[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/

export interface ApiErrorBody {
  error: {
    code: ApiErrorCode
    message: string
    docsUrl: string
  }
  requestId: string
}

export function parseApiError(value: unknown): ApiErrorBody | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const err = record.error
  if (!err || typeof err !== 'object' || typeof record.requestId !== 'string') return null
  const e = err as Record<string, unknown>
  if (
    typeof e.code !== 'string' ||
    !API_ERROR_CODE_SET.has(e.code) ||
    typeof e.message !== 'string' ||
    typeof e.docsUrl !== 'string'
  ) {
    return null
  }
  return {
    error: {
      code: e.code as ApiErrorCode,
      message: e.message,
      docsUrl: e.docsUrl,
    },
    requestId: record.requestId,
  }
}

function hasSlashOrControlChar(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f || code === 0x2f || code === 0x5c) return true
  }
  return false
}

export function validateDispatchName(raw: string): { ok: true; name: string; nameLower: string } | { ok: false; error: string } {
  const name = raw.trim()
  if (!name) return { ok: false, error: 'Enter a name.' }
  if (name.length > 255) return { ok: false, error: 'Name must be 255 characters or fewer.' }
  if (name === '.' || name === '..') return { ok: false, error: 'That name is reserved.' }
  if (hasSlashOrControlChar(name)) {
    return { ok: false, error: 'Names cannot contain slashes or control characters.' }
  }
  return { ok: true, name, nameLower: name.toLowerCase() }
}

function normalizeShareEmail(raw: string): string | null {
  const value = String(raw || '').trim().toLowerCase()
  if (!value || value.length > 254 || !SHARE_EMAIL_PATTERN.test(value)) return null
  return value
}

export function parseShareRecipients(raw: string | string[]): { emails: string[]; invalid: string[] } {
  const parts = (Array.isArray(raw) ? raw : String(raw || '').split(/[\s,;]+/)).map((part) => part.trim()).filter(Boolean)
  const emails: string[] = []
  const invalid: string[] = []
  for (const part of parts) {
    const email = normalizeShareEmail(part)
    if (!email) invalid.push(part)
    else if (!emails.includes(email)) emails.push(email)
  }
  return { emails, invalid }
}

function recipientLists(to: string, cc = '', bcc = ''): { to: string[]; cc: string[]; bcc: string[] } {
  const seen = new Set<string>()
  const list = (value: string) =>
    value
      .split(/[,;]/)
      .map((v) => v.trim().toLowerCase())
      .filter((v) => {
        if (!v || seen.has(v)) return false
        seen.add(v)
        return true
      })
  return { to: list(to), cc: list(cc), bcc: list(bcc) }
}

export function validRecipientLists(to: unknown, cc?: unknown, bcc?: unknown): boolean {
  if (typeof to !== 'string' || (cc !== undefined && typeof cc !== 'string') || (bcc !== undefined && typeof bcc !== 'string')) {
    return false
  }
  if ([to, cc, bcc].some((v) => typeof v === 'string' && (v.length > 3200 || /[\r\n]/.test(v)))) {
    return false
  }
  const roles = recipientLists(to, cc as string | undefined, bcc as string | undefined)
  const all = [...roles.to, ...roles.cc, ...roles.bcc]
  return all.length > 0 && all.length <= 10 && all.every((v) => v.length <= 320 && RECIPIENT_ADDRESS_PATTERN.test(v))
}
