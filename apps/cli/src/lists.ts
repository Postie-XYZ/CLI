import { createHash } from 'node:crypto'
import { invalidInput } from '@postie-internal/cli-common/errors'
import type { CommandSpec } from './definition.ts'
import type { ResolvedAuth } from '@postie-internal/client/profiles'
import type { PostieHttpClient } from '@postie-internal/client/http'
import { writeSuccess, type CliIo, type OutputMode } from '@postie-internal/cli-common/output'
import { terminalResult } from '@postie-internal/cli-common/terminal'

type Row = Record<string, unknown>
type Query = Record<string, string | number | undefined>
type Resume = { v: 1; scope: string; limit: number | null; cursor: string | null; id: string }
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('base64url')

function decode(token: string): Resume {
  if (token.length <= 16384 && /^[\w-]+$/.test(token)) {
    try {
      const r = JSON.parse(Buffer.from(token, 'base64url').toString()) as Resume
      if (
        r.v === 1 &&
        typeof r.scope === 'string' &&
        typeof r.id === 'string' &&
        r.id &&
        (r.limit === null || (Number.isInteger(r.limit) && r.limit >= 1 && r.limit <= 100)) &&
        (r.cursor === null || (typeof r.cursor === 'string' && r.cursor))
      )
        return r
    } catch {
      /* Report all invalid tokens consistently. */
    }
  }
  throw invalidInput('Invalid --resume token. Restart the list.')
}

// Keep the effective page size in the printed next command, even when the
// size originally came from a resume token. Unpaged Dispatch stays opt-in.
export function prepareList(spec: CommandSpec, flags: Map<string, string[]>, all: boolean) {
  if (!spec.selectableFields) return
  const dispatch = spec.command === 'dispatch list'
  const resume = flags.has('resume') ? decode(flags.get('resume')![0]) : undefined
  if (flags.has('cursor') && (!flags.get('cursor')![0] || (dispatch && !flags.has('limit'))))
    throw invalidInput('Pass a nonempty cursor with the original --limit.')
  if (!flags.has('limit')) {
    const size = resume?.limit ?? (dispatch && (all || flags.has('max-items')) ? 100 : undefined)
    if (size) flags.set('limit', [String(size)])
  }
  return resume
}

// This local comparison survives access-token renewal. Only the server
// authenticates the request, including the refetch of a partial page.
function principal(auth: ResolvedAuth) {
  if (auth.kind === 'session' && auth.token) {
    try {
      const claims = JSON.parse(Buffer.from(auth.token.split('.')[1], 'base64url').toString())
      if (typeof claims.sub === 'string') return [claims.sub, claims.sid]
    } catch {
      /* Fall back to the exact credential for opaque tokens. */
    }
  }
  return auth.token
}

interface ListOptions {
  resume?: Resume
  auth: ResolvedAuth
  defaultLimit?: number
  onInterrupt: (handler: () => void) => () => void
  client: PostieHttpClient
  io: CliIo
  mode: OutputMode
  flag: (key: string) => string | undefined
  has: (key: string) => boolean
}

export function listReader({ client, io, mode, auth, resume, defaultLimit, flag, has, onInterrupt }: ListOptions) {
  /** `receivedSince` (epoch ms) follows pages of a newest-first list and stops at the first older item. */
  return async (path: string, filters: Query = {}, dispatchText?: (items: Row[]) => string, receivedSince?: number) => {
    const dispatch = io.command === 'dispatch list'
    const fields = flag('fields')
      ?.split(',')
      .map((key) => key.trim())
    const stream = has('jsonl')
    const all = has('all') || receivedSince !== undefined
    const cap = Number(flag('max-items') ?? Infinity)
    const limit = flag('limit') !== undefined ? Number(flag('limit')) : defaultLimit
    const scope = hash([auth.apiUrl, auth.kind, principal(auth), path, filters, limit])
    if (resume && (resume.scope !== scope || resume.limit !== (limit ?? null)))
      throw invalidInput('Use --resume with the original account, location, filters and limit.')
    let cursor = resume?.cursor ?? flag('cursor')
    let boundary = resume?.id
    const seen = new Set<string>()
    const rows: Row[] = []
    let count = 0
    let bytes = 0
    let reachedOlder = false
    const controller = new AbortController()
    const { signal } = controller
    const cleanup = onInterrupt(() => controller.abort(new Error('List interrupted.')))
    try {
      for (;;) {
        signal.throwIfAborted()
        if (cursor !== undefined) seen.add(hash(cursor))
        const result = await client.requestJson<Row[] | { items: Row[] }>({
          method: 'GET',
          signal,
          path,
          query: { ...filters, limit: flag('limit') === undefined ? undefined : limit, cursor },
        })
        signal.throwIfAborted()
        const items = Array.isArray(result.data) ? result.data : result.data?.items
        if (!Array.isArray(items) || dispatch === Array.isArray(result.data))
          throw invalidInput('Unexpected list response. Check the server version.')
        const next = result.nextCursor
        if ((all || resume || (dispatch && limit !== undefined)) && next === undefined)
          throw invalidInput('This server did not return a page. Check its version.')
        if (next != null && (typeof next !== 'string' || !next || seen.has(hash(next))))
          throw invalidInput('Invalid or repeated page cursor. Restart the list.')
        let start = 0
        if (boundary) {
          start = items.findIndex((item) => item.id === boundary) + 1
          if (!start) throw invalidInput('The resume item moved or disappeared. Restart the list.')
          boundary = undefined
        }
        let index = start
        for (; index < items.length && count < cap; index++) {
          const item = items[index]
          if (receivedSince !== undefined && typeof item.receivedAt === 'number' && item.receivedAt < receivedSince) {
            reachedOlder = true
            break
          }
          const row = fields
            ? Object.fromEntries(fields.filter((k) => Object.hasOwn(item, k)).map((k) => [k, item[k]]))
            : item
          if (stream) {
            const line = JSON.stringify(row) + '\n'
            if (io.writeBytes) await io.writeBytes(Buffer.from(line))
            else io.stdout(line)
          } else {
            bytes += Buffer.byteLength(JSON.stringify(row))
            if (bytes > 16 * 1024 * 1024 || count >= 10000)
              throw invalidInput('Too many results to collect. Use --jsonl for large exports.')
            rows.push(row)
          }
          signal.throwIfAborted()
          count++
        }
        if (all && count < cap && next && !reachedOlder) {
          cursor = next
          continue
        }
        if (stream) return
        let token: string | undefined
        if (index < items.length && receivedSince === undefined) {
          const id = items[index - 1].id
          if (typeof id !== 'string' || !id) throw invalidInput('Cannot resume without an item ID.')
          const value: Resume = { v: 1, scope, limit: limit ?? null, cursor: cursor ?? null, id }
          token = Buffer.from(JSON.stringify(value)).toString('base64url')
        }
        writeSuccess(io, mode, {
          data: dispatch ? { ...result.data, items: rows } : rows,
          nextCursor: receivedSince === undefined ? next : null,
          resume: token,
          requestId: result.requestId,
          human: () =>
            dispatchText && !fields
              ? dispatchText(rows)
              : terminalResult(io.command!, rows, io.columns ?? 100, fields),
        })
        return
      }
    } finally {
      cleanup()
    }
  }
}

export type ListReader = ReturnType<typeof listReader>
