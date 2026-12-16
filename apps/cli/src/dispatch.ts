// `postie dispatch …` (#416): Postie Dispatch files over the /v1 API.
// File bytes go straight to and from storage through short-lived signed links.
// Those requests never carry the API credential and refuse redirects.
import { validateDispatchName, DISPATCH_MAX_FILE_BYTES, parseShareRecipients, DISPATCH_SHARE_MAX_RECIPIENTS } from '@postie-internal/client/validation'
import { Blocked, fileSize, preview } from './preview.ts'
import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, renameSync, rmSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { basename, resolve } from 'node:path'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { CliError, EXIT_CODES, invalidInput } from '@postie-internal/cli-common/errors'
import type { ApiOperationId } from '@postie-internal/client/contract'
import { define, type CommandSpec } from './definition.ts'
import type { ListReader } from './lists.ts'
import type { PostieHttpClient } from '@postie-internal/client/http'
import { writeSuccess, type CliIo, type OutputMode } from '@postie-internal/cli-common/output'

type DispatchOperationId = Extract<ApiOperationId, `${string}Dispatch${string}`>

/** Commands that run several operations in turn; the only CLI commands shared by more than one operation. */
export const DISPATCH_MULTI_OPERATION_COMMANDS: readonly string[] = ['dispatch upload']

export const DISPATCH_COMMANDS: Record<DispatchOperationId, CommandSpec> = {
  listDispatchSpaces: define({ command: 'dispatch spaces list', operationId: 'listDispatchSpaces', summary: 'List your Dispatch spaces: your own first, then shared ones.' }),
  listDispatchItems: define({ command: 'dispatch list', operationId: 'listDispatchItems', summary: 'List or search files and folders, Trash, or files shared with you.', optional: ['space', 'folder', 'q', 'trash', 'shared', 'limit', 'cursor'] }),
  resolveDispatchPath: define({ command: 'dispatch resolve', operationId: 'resolveDispatchPath', summary: 'Find the ID and kind of a file or folder by absolute path.', args: ['remotePath'], optional: ['space'] }),
  getDispatchItem: define({ command: 'dispatch info', operationId: 'getDispatchItem', summary: 'Show one file or folder: where it is, size, checksum and versions.', args: ['itemId'], optional: ['space'] }),
  getDispatchPreview: define({ command: 'dispatch view', operationId: 'getDispatchPreview', summary: 'Open a file in the browser (a link that works for 5 minutes).', args: ['itemId'], optional: ['space', 'no-browser'] }),
  getDispatchDownload: define({ command: 'dispatch download', operationId: 'getDispatchDownload', summary: 'Download a file.', args: ['itemId'], optional: ['space', 'out', 'force'] }),
  createDispatchFolder: define({ command: 'dispatch create-folder', operationId: 'createDispatchFolder', summary: 'Create a folder.', args: ['name'], optional: ['space', 'folder'] }),
  startDispatchUpload: define({ command: 'dispatch upload', operationId: 'startDispatchUpload', summary: 'Upload a file. A same-name file is replaced and kept as a version.', args: ['path'], optional: ['space', 'folder', 'name', 'mime-type'] }),
  signDispatchUploadParts: define({ command: 'dispatch upload', operationId: 'signDispatchUploadParts', summary: 'Upload a file (gets links for each part).', args: ['path'], optional: ['space', 'folder', 'name', 'mime-type'] }),
  completeDispatchUpload: define({ command: 'dispatch upload', operationId: 'completeDispatchUpload', summary: 'Upload a file (saves it once every part is sent).', args: ['path'], optional: ['space', 'folder', 'name', 'mime-type'] }),
  abortDispatchUpload: define({ command: 'dispatch abort-upload', operationId: 'abortDispatchUpload', summary: 'Cancel an unfinished upload and free its space.', args: ['sessionId'] }),
  trashDispatchItems: define({ command: 'dispatch trash', operationId: 'trashDispatchItems', summary: 'Move files or folders to Trash.', args: ['itemId...'] }),
  restoreDispatchItems: define({ command: 'dispatch restore', operationId: 'restoreDispatchItems', summary: 'Restore files or folders from Trash.', args: ['itemId...'] }),
  listDispatchShareLinks: define({ command: 'dispatch share-links list', operationId: 'listDispatchShareLinks', summary: 'List a file\'s share links.', args: ['itemId'] }),
  createDispatchShareLink: define({ command: 'dispatch share-links create', operationId: 'createDispatchShareLink', summary: 'Make a share link (shown once).', args: ['itemId'], required: ['access'], optional: ['space', 'days', 'to', 'password-stdin'] }),
  revokeDispatchShareLink: define({ command: 'dispatch share-links revoke', operationId: 'revokeDispatchShareLink', summary: 'Turn off a share link.', args: ['linkId'] }),
}

export interface DispatchCommandContext {
  resolveWorkspaceId: () => Promise<string>
  list: ListReader
  client: PostieHttpClient
  wsPath: (suffix: string) => Promise<string>
  io: CliIo
  mode: OutputMode
  agent: boolean
  /** Positionals after `dispatch`. */
  args: readonly string[]
  flag: (name: string) => string | undefined
  flags: (name: string) => string[]
  has: (name: string) => boolean
  fetchImpl: typeof fetch
  openBrowser: (url: string) => void
  sleep: (ms: number) => Promise<void>
  now: () => number
  /** Calls `handler` on the first Ctrl+C until the returned function is called. A second Ctrl+C still quits at once. */
  onInterrupt: (handler: () => void) => () => void
}

interface SignedPart {
  partNumber: number
  url: string
  method: 'PUT'
  headers: Record<string, string>
  contentLength: number
  expiresAt: number
}

interface Breadcrumb { id: string; name: string }
interface ItemSummary {
  id: string
  kind: 'file' | 'folder'
  name: string
  sizeBytes: number
  mimeType?: string | null
  sha256?: string | null
  path?: Breadcrumb[]
  versionCount?: number
  trashedAt?: number | null
  createdAt?: number
  updatedAt?: number
}
interface ItemDetail { item: ItemSummary; space: { id: string; kind: string; name: string }; path: Breadcrumb[]; role: string }

type StartResult =
  | { mode: 'immediate'; item: ItemSummary; space: unknown }
  | { mode: 'multipart'; sessionId: string; partSizeBytes: number; partCount: number; expiresAt: number; parts: SignedPart[]; space: unknown }

interface DownloadLink { url: string; filename?: string; contentType: string; sizeBytes?: number; expiresAt: number }
interface BulkResult { done: string[]; failed: Array<{ id: string; message: string }> }

/** Parts sent at once. Four keeps memory to four parts and a connection busy without queueing. */
const PART_CONCURRENCY = 4
const PART_ATTEMPTS = 3
const SIGN_BATCH = 32
/** Fetch fresh part links when one has less than this left. */
const LINK_REFRESH_MS = 30_000
const PART_TIMEOUT_MS = 10 * 60_000
const BULK_LIMIT = 200
const DEFAULT_SHARE_DAYS = 14

function requireArg(args: readonly string[], index: number, label: string): string {
  const value = args[index]
  if (!value) throw invalidInput(`Missing required argument <${label}>.`)
  return value
}

const cancelled = (what: string) => new CliError({ code: 'cancelled', message: `${what} cancelled.`, exitCode: EXIT_CODES.unexpected })

function storageError(message: string, retryable = true): CliError {
  return new CliError({ code: 'storage_unavailable', message, exitCode: EXIT_CODES.unavailable, retryable })
}

/** A request to storage: no credential, no redirects. */
async function storageFetch(ctx: DispatchCommandContext, url: string, init: RequestInit): Promise<Response> {
  try {
    return await ctx.fetchImpl(url, { ...init, redirect: 'error' })
  } catch (cause) {
    if (cause instanceof Error && (cause.name === 'AbortError' || cause.name === 'TimeoutError')) throw cause
    const message = cause instanceof Error ? cause.message : String(cause)
    throw storageError(/redirect/i.test(message) ? 'Storage tried to redirect the transfer; refused.' : `Could not reach storage: ${message}`)
  }
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let value = bytes / 1024
  let unit = 0
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1 }
  return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unit]}`
}

function viewFromFlags(ctx: DispatchCommandContext): 'files' | 'trash' | 'shared-with-me' {
  if (ctx.has('trash') && ctx.has('shared')) throw invalidInput('Use --trash or --shared, not both.')
  return ctx.has('trash') ? 'trash' : ctx.has('shared') ? 'shared-with-me' : 'files'
}

/** `/Transfer/2026` style, from the top of the space. */
const pathText = (crumbs: readonly Breadcrumb[]) => `/${crumbs.map((crumb) => crumb.name).join('/')}`

async function resolveRemotePath(ctx: DispatchCommandContext, path: string) {
  if (!path.startsWith('/')) throw invalidInput('Use an absolute Dispatch path.')
  const result = await ctx.client.requestJson<{ id: string; kind: 'folder' | 'file' }>({
    method: 'GET', path: await ctx.wsPath('/dispatch/resolve'), query: { spaceId: ctx.flag('space'), path },
  })
  if (!result.data?.id || typeof result.data.id !== 'string' || !['folder','file'].includes(result.data.kind))
    throw invalidInput('No usable Dispatch match. Check the path or use an item ID.')
  return result
}

async function itemArgument(ctx: DispatchCommandContext, index: number, fileOnly = true) {
  const value = requireArg(ctx.args, index, 'itemId')
  if (!value.startsWith('/')) {
    if (ctx.flag('space')) throw invalidInput('Use --space only with an absolute path.')
    return value
  }
  const { data } = await resolveRemotePath(ctx, value)
  if (fileOnly && data.kind !== 'file') throw invalidInput('Choose a file for this operation.')
  return data.id
}

async function resolveRemoteFolder(ctx: DispatchCommandContext, value: string) {
  const result = await resolveRemotePath(ctx, value)
  if (result.data.kind !== 'folder') throw invalidInput('The selected path must be a folder.')
  return result.data.id
}

/**
 * `--folder` as an ID, or as a path from the top of the space when it starts
 * with "/" (#508). A path is found one folder at a time; names match as the
 * screen does, ignoring case. Returns undefined for the top of the space.
 */
async function resolveFolder(ctx: DispatchCommandContext): Promise<string | undefined> {
  const value = ctx.flag('folder')
  if (value === undefined || !value.startsWith('/')) return value
  const names = value.split('/').map((part) => part.trim()).filter(Boolean)
  if (names.length && (ctx.has('dry-run') || ctx.flag('limit') || ctx.has('all') || ctx.flag('max-items') || ctx.flag('resume'))) {
    return resolveRemoteFolder(ctx, value)
  }
  let folderId: string | undefined
  const walked: Breadcrumb[] = []
  for (const name of names) {
    const res = await ctx.client.requestJson<{ items: ItemSummary[] }>({
      method: 'GET',
      path: await ctx.wsPath('/dispatch/items'),
      query: { spaceId: ctx.flag('space'), folderId, view: 'files' },
    })
    const match = res.data.items.find((item) => item.kind === 'folder' && item.name.toLowerCase() === name.toLowerCase())
    if (!match) {
      if (res.data.items.length >= 500) {
        return resolveRemoteFolder(ctx, value)
      }
      throw new CliError({
        code: 'not_found',
        message: `No folder named "${name}" in ${pathText(walked)}. Run "postie dispatch list${folderId ? ` --folder ${folderId}` : ''}" to see what is there.`,
        exitCode: EXIT_CODES.notFound,
      })
    }
    walked.push({ id: match.id, name: match.name })
    folderId = match.id
  }
  return folderId
}

/** SHA-256 of a file, read once from disk. */
async function fileSha256(path: string, signal: AbortSignal): Promise<string> {
  const hash = createHash('sha256')
  await pipeline(createReadStream(path), hash, { signal })
  return hash.digest('hex')
}

async function bulk(ctx: DispatchCommandContext, action: 'trash' | 'restore'): Promise<number> {
  const ids = [...new Set(ctx.args.slice(1))]
  if (ids.some(id => id.startsWith('/'))) throw invalidInput('Trash and restore require item IDs.')
  if (!ids.length) throw invalidInput('Give at least one <itemId>.')
  const result: BulkResult = { done: [], failed: [] }
  let requestId: string | undefined
  // The API takes up to 200 items per call; larger lists go in parts.
  for (let start = 0; start < ids.length; start += BULK_LIMIT) {
    const res = await ctx.client.requestJson<BulkResult>({
      method: 'POST',
      path: await ctx.wsPath(`/dispatch/items/${action}`),
      body: { itemIds: ids.slice(start, start + BULK_LIMIT) },
    })
    result.done.push(...res.data.done)
    result.failed.push(...res.data.failed)
    requestId = res.requestId
  }
  const verb = action === 'trash' ? 'Moved to Trash' : 'Restored'
  writeSuccess(ctx.io, ctx.mode, {
    data: result,
    requestId,
    human: () => [
      `${verb}: ${result.done.length}`,
      ...result.failed.map((failure) => `Not done ${failure.id}: ${failure.message}`),
    ].join('\n'),
  })
  return EXIT_CODES.ok
}

async function download(ctx: DispatchCommandContext): Promise<number> {
  const itemId = await itemArgument(ctx, 1)
  const link = await ctx.client.requestJson<DownloadLink>({
    method: 'GET',
    path: await ctx.wsPath(`/dispatch/items/${encodeURIComponent(itemId)}/download`),
  })
  const outFlag = ctx.flag('out')
  const toStdout = outFlag === '-'
  // A name from the server is only ever used as a file name in the current folder.
  const target = toStdout ? '-' : resolve(outFlag ?? basename(link.data.filename || itemId))
  if (!toStdout && existsSync(target) && !ctx.has('force')) {
    throw invalidInput(`${target} already exists. Pass --force to replace it, or --out <path>.`, 'file_exists')
  }
  const controller = new AbortController()
  const stopListening = ctx.onInterrupt(() => controller.abort())
  try {
    return await saveDownload(ctx, link, target, toStdout, controller.signal)
  } catch (error) {
    if (controller.signal.aborted) throw cancelled('Download')
    throw error
  } finally {
    stopListening()
  }
}

async function saveDownload(
  ctx: DispatchCommandContext,
  link: { data: DownloadLink; requestId?: string },
  target: string,
  toStdout: boolean,
  signal: AbortSignal,
): Promise<number> {
  const response = await storageFetch(ctx, link.data.url, { method: 'GET', signal })
  if (!response.ok || !response.body) throw storageError(`Storage answered HTTP ${response.status} for the download.`)

  let received = 0
  const counter = new Transform({
    transform(chunk: Buffer, _encoding, done) { received += chunk.length; done(null, chunk) },
  })
  const source = Readable.fromWeb(response.body as import('node:stream/web').ReadableStream<Uint8Array>)
  if (toStdout) {
    if (!ctx.io.writeBytes) throw invalidInput('Writing to stdout is not available here.')
    const write = ctx.io.writeBytes
    for await (const chunk of source.pipe(counter)) {
      if (signal.aborted) throw cancelled('Download')
      await write(chunk as Uint8Array)
    }
    if (link.data.sizeBytes !== undefined && received !== link.data.sizeBytes) {
      throw storageError(`Downloaded ${received} bytes but expected ${link.data.sizeBytes}.`)
    }
  } else {
    // Written beside the target first, so a failed download never leaves half a file under its name.
    const partial = `${target}.postie-partial`
    try {
      await pipeline(source, counter, createWriteStream(partial, { mode: 0o600 }), { signal })
      if (link.data.sizeBytes !== undefined && received !== link.data.sizeBytes) {
        throw storageError(`Downloaded ${received} bytes but expected ${link.data.sizeBytes}.`)
      }
      renameSync(partial, target)
    } catch (error) {
      rmSync(partial, { force: true })
      throw error
    }
  }
  if (toStdout) return EXIT_CODES.ok
  writeSuccess(ctx.io, ctx.mode, {
    data: { path: target, bytes: received, contentType: link.data.contentType },
    requestId: link.requestId,
    human: () => `Saved ${formatBytes(received)} to ${target}`,
  })
  return EXIT_CODES.ok
}

async function upload(ctx: DispatchCommandContext): Promise<number> {
  const path = requireArg(ctx.args, 1, 'path')
  const size = fileSize(path)
  const validated = validateDispatchName(ctx.flag('name') ?? basename(path))
  if (!validated.ok) throw new Blocked(validated.error)
  const filename = validated.name
  if (size > DISPATCH_MAX_FILE_BYTES) throw new Blocked('File exceeds the Dispatch size limit.')
  const uploadsPath = await ctx.wsPath('/dispatch/uploads')
  const folderId = await resolveFolder(ctx)
  if (ctx.has('dry-run')) {
    const workspace = await ctx.resolveWorkspaceId()
    const { data: me } = await ctx.client.requestJson<{ permissions: string[] }>({ method: 'GET', path: '/v1/me' })
    if (!me.permissions.includes('dispatch:add')) throw new Blocked('Upload requires dispatch:add.', true)
    const spaceId = ctx.flag('space')
    const result = await ctx.client.requestJson<{
      space: { id: string; role: string } | null
      items: ItemSummary[]
    }>({
      method: 'GET',
      path: await ctx.wsPath('/dispatch/items'),
      query: { spaceId, folderId, limit: 1 },
    })
    if (result.nextCursor === undefined) throw new Blocked('Server does not support read-only folder checks.')
    const { space, items } = result.data
    if (space && !['manager', 'editor'].includes(space.role)) throw new Blocked('Folder is read-only.', true)
    const checked: Record<string, unknown> = {
      workspace,
      spaceId: space?.id ?? 'personal',
      folderId: folderId ?? null,
      filename,
      sizeBytes: size,
    }
    const unknown = ['Final quota and name availability']
    let match: Pick<ItemSummary, 'kind'> | undefined = items.find(
      (item) => item.name.toLowerCase() === validated.nameLower,
    )
    const folder = ctx.flag('folder')
    if (!match && result.nextCursor && (!folderId || folder?.startsWith('/'))) {
      try {
        const path = (folderId ? folder!.replace(/\/+$/, '') : '') + '/' + filename
        const resolved = await resolveRemotePath(ctx, path)
        match = resolved.data
      } catch (error) {
        if (!(error instanceof CliError && error.code === 'not_found')) throw error
      }
    }
    if (match?.kind === 'folder') throw new Blocked('A folder already uses that name.')
    if (match) checked.likelyAction = 'replace'
    else if (!result.nextCursor || !folderId || folder?.startsWith('/')) checked.likelyAction = 'create'
    else unknown.push('Name conflict beyond the visible page')
    return preview(ctx.io, ctx.mode, checked, unknown)
  }
  // Listen for Ctrl+C before asking for the upload: the server reserves space
  // as soon as it starts one, so a cancel at any point must hand it back.
  const controller = new AbortController()
  const stopListening = ctx.onInterrupt(() => controller.abort())
  try {
    // The checksum is worked out first, so it can be stored with the file (#508).
    if (!ctx.agent && size >= 64 * 1024 * 1024) ctx.io.stderr(`Checking ${filename} (${formatBytes(size)})…\n`)
    let sha256: string
    try {
      sha256 = await fileSha256(path, controller.signal)
    } catch {
      if (controller.signal.aborted) throw cancelled('Upload')
      throw invalidInput(`Cannot read ${path}.`)
    }
    return await sendUpload(ctx, { path, size, filename, uploadsPath, folderId, sha256, signal: controller.signal })
  } finally {
    stopListening()
  }
}

/** The upload result line; says plainly when the server could not keep the checksum. */
function uploadedText(item: ItemSummary, sha256: string): string {
  const stored = item.sha256 === sha256
  return [
    `Uploaded ${item.name} (${formatBytes(item.sizeBytes)}) as ${item.id}`,
    `SHA-256 ${sha256}${stored ? '' : ' (not stored: this server does not keep checksums yet)'}`,
  ].join('\n')
}

async function sendUpload(
  ctx: DispatchCommandContext,
  input: { path: string; size: number; filename: string; uploadsPath: string; folderId: string | undefined; sha256: string; signal: AbortSignal },
): Promise<number> {
  const { path, size, filename, uploadsPath, folderId, sha256, signal } = input
  const started = await ctx.client.requestJson<StartResult>({
    method: 'POST',
    path: uploadsPath,
    body: {
      filename,
      sizeBytes: size,
      mimeType: ctx.flag('mime-type') ?? null,
      sha256,
      ...(ctx.flag('space') ? { spaceId: ctx.flag('space') } : {}),
      ...(folderId ? { parentId: folderId } : {}),
    },
  })
  if (started.data.mode === 'immediate') {
    const item = started.data.item
    writeSuccess(ctx.io, ctx.mode, {
      data: { ...started.data, sha256 },
      requestId: started.requestId,
      human: () => uploadedText(item, sha256),
    })
    return EXIT_CODES.ok
  }

  const session = started.data
  const sessionPath = `${uploadsPath}/${encodeURIComponent(session.sessionId)}`
  // Free the reserved space; the original error is what the caller needs to see.
  const abortSession = () => ctx.client.requestJson({ method: 'POST', path: `${sessionPath}/abort` }).catch(() => {})
  if (signal.aborted) {
    await abortSession()
    throw cancelled('Upload')
  }
  if (!ctx.agent) ctx.io.stderr(`Uploading ${filename} (${formatBytes(size)}, ${session.partCount} part${session.partCount === 1 ? '' : 's'}), upload ${session.sessionId}\n`)
  const signed = new Map(session.parts.map((part) => [part.partNumber, part]))
  const etags = new Map<number, string>()
  let handle: Awaited<ReturnType<typeof open>>
  try {
    handle = await open(path, 'r')
  } catch {
    await abortSession()
    throw invalidInput(`Cannot read ${path}.`)
  }
  let sent = 0
  let lastReported = 0

  const fresh = (part: SignedPart | undefined) => part && part.expiresAt - ctx.now() > LINK_REFRESH_MS
  let signing: Promise<void> | null = null
  // One signing call at a time. Each signs the part asked for and the unsigned or stale parts after it.
  const ensureSigned = async (partNumber: number) => {
    for (let round = 0; round < 3 && !fresh(signed.get(partNumber)); round += 1) {
      if (signing) { await signing; continue }
      const wanted: number[] = []
      for (let n = partNumber; n <= session.partCount && wanted.length < SIGN_BATCH; n += 1) {
        if (!etags.has(n) && !fresh(signed.get(n))) wanted.push(n)
      }
      signing = ctx.client.requestJson<{ parts: SignedPart[] }>({ method: 'POST', path: `${sessionPath}/parts`, body: { partNumbers: wanted } })
        .then((res) => { for (const part of res.data.parts) signed.set(part.partNumber, part) })
        .finally(() => { signing = null })
      await signing
    }
  }

  const sendPart = async (partNumber: number) => {
    for (let attempt = 1; ; attempt += 1) {
      if (signal.aborted) throw cancelled('Upload')
      await ensureSigned(partNumber)
      const part = signed.get(partNumber)
      if (!part) throw storageError(`No upload link for part ${partNumber}.`, false)
      const bytes = new Uint8Array(part.contentLength)
      const { bytesRead } = await handle.read(bytes, 0, part.contentLength, (partNumber - 1) * session.partSizeBytes)
      if (bytesRead !== part.contentLength) throw invalidInput(`${path} changed while uploading.`, 'file_changed')
      try {
        const response = await storageFetch(ctx, part.url, {
          method: part.method,
          headers: part.headers,
          body: bytes,
          signal: AbortSignal.any([signal, AbortSignal.timeout(PART_TIMEOUT_MS)]),
        })
        const etag = response.headers.get('etag')
        if (response.ok && etag) {
          etags.set(partNumber, etag)
          sent += part.contentLength
          if (!ctx.agent && size > 0 && (sent - lastReported) / size >= 0.05) {
            lastReported = sent
            ctx.io.stderr(`  ${Math.floor((sent / size) * 100)}%\n`)
          }
          return
        }
        // An expired or refused link gets a fresh one on the next try.
        if (response.status === 403) signed.delete(partNumber)
        if (attempt >= PART_ATTEMPTS) throw storageError(`Storage refused part ${partNumber} (HTTP ${response.status}).`)
      } catch (error) {
        if (signal.aborted) throw cancelled('Upload')
        if (error instanceof CliError && error.code !== 'storage_unavailable') throw error
        if (attempt >= PART_ATTEMPTS) throw error instanceof CliError ? error : storageError(`Part ${partNumber} failed: ${String(error)}`)
      }
      await ctx.sleep(500 * 2 ** (attempt - 1))
    }
  }

  try {
    let next = 1
    const worker = async () => {
      while (next <= session.partCount) {
        const partNumber = next
        next += 1
        await sendPart(partNumber)
      }
    }
    await Promise.all(Array.from({ length: Math.min(PART_CONCURRENCY, session.partCount) }, worker))
    if (signal.aborted) throw cancelled('Upload')
    const parts = [...etags.entries()].sort(([a], [b]) => a - b).map(([partNumber, etag]) => ({ partNumber, etag }))
    const completed = await ctx.client.requestJson<{ item: ItemSummary }>({
      method: 'POST',
      path: `${sessionPath}/complete`,
      body: { parts },
    })
    writeSuccess(ctx.io, ctx.mode, {
      data: { ...completed.data, sha256 },
      requestId: completed.requestId,
      human: () => uploadedText(completed.data.item, sha256),
    })
    return EXIT_CODES.ok
  } catch (error) {
    await abortSession()
    throw signal.aborted ? cancelled('Upload') : error
  } finally {
    await handle.close()
  }
}

async function info(ctx: DispatchCommandContext): Promise<number> {
  const itemId = await itemArgument(ctx, 1, false)
  let res: { data: ItemDetail; requestId?: string }
  try {
    res = await ctx.client.requestJson<ItemDetail>({ method: 'GET', path: await ctx.wsPath(`/dispatch/items/${encodeURIComponent(itemId)}`) })
  } catch (error) {
    // A server from before #508 has no such operation.
    if (error instanceof CliError && error.code === 'not_found' && /No API operation has this path/.test(error.message)) {
      throw new CliError({ code: 'not_supported', message: 'This Postie server does not support "dispatch info" yet. Use "postie dispatch list --q <name>".', exitCode: EXIT_CODES.unavailable })
    }
    throw error
  }
  const { item, space, path } = res.data
  const when = (ms: number | null | undefined) => (ms ? new Date(ms).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : '')
  writeSuccess(ctx.io, ctx.mode, {
    data: res.data,
    requestId: res.requestId,
    human: () => [
      `${item.name}${item.kind === 'folder' ? '/' : ''}`,
      `  ID        ${item.id}`,
      `  Where     ${space.name} ${pathText(path)}`,
      ...(item.kind === 'file'
        ? [
            `  Size      ${formatBytes(item.sizeBytes)} (${item.sizeBytes} bytes)`,
            `  Type      ${item.mimeType ?? 'unknown'}`,
            `  SHA-256   ${item.sha256 ?? 'none (uploaded without one)'}`,
            `  Versions  ${item.versionCount ?? 0} earlier`,
          ]
        : []),
      `  Updated   ${when(item.updatedAt)}`,
      ...(item.trashedAt ? [`  In Trash  since ${when(item.trashedAt)}`] : []),
    ].join('\n'),
  })
  return EXIT_CODES.ok
}

async function share(ctx: DispatchCommandContext): Promise<number> {
  const action = ctx.args[1]
  if (action === 'list') {
    const itemId = requireArg(ctx.args, 2, 'itemId')
    const res = await ctx.client.requestJson({ method: 'GET', path: await ctx.wsPath(`/dispatch/items/${encodeURIComponent(itemId)}/share-links`) })
    writeSuccess(ctx.io, ctx.mode, { data: res.data, requestId: res.requestId })
    return EXIT_CODES.ok
  }
  if (action === 'create') {
    const itemId = await itemArgument(ctx, 2, false)
    const access = ctx.flag('access')
    if (access !== 'anyone' && access !== 'password' && access !== 'email') {
      throw invalidInput('Pass --access anyone, --access password or --access email.')
    }
    const rawDays = ctx.flag('days')
    const days = rawDays === undefined ? DEFAULT_SHARE_DAYS : Number(rawDays)
    if (!Number.isInteger(days) || days < 1) throw invalidInput('--days must be a whole number of days.')
    const recipients = ctx.flags('to').flatMap((value) => value.split(',')).map((value) => value.trim()).filter(Boolean)
    if (access === 'email' && !recipients.length) throw invalidInput('Email links need at least one --to <address>.')
    const parsed = parseShareRecipients(recipients)
    if (parsed.invalid.length || parsed.emails.length > DISPATCH_SHARE_MAX_RECIPIENTS)
      throw new Blocked('Check the share recipients.')
    if (ctx.has('dry-run')) {
      const { data } = await ctx.client.requestJson<{ canCreate: boolean; maxLinkDays: number }>({
        method: 'GET',
        path: await ctx.wsPath(`/dispatch/items/${encodeURIComponent(itemId)}/share-links`),
      })
      if (!data.canCreate) throw new Blocked('Sharing is unavailable for this item.', true)
      if (days > data.maxLinkDays) throw new Blocked('Expiry exceeds the workspace limit.')
      const unknown = ['Access-specific policy and publication']
      if (access === 'password') unknown.push('Password left unread')
      return preview(
        ctx.io,
        ctx.mode,
        {
          workspace: await ctx.resolveWorkspaceId(),
          itemId,
          access,
          recipients: parsed.emails,
          expiresInDays: days,
          maxLinkDays: data.maxLinkDays,
        },
        unknown,
      )
    }
    let password: string | undefined
    if (access === 'password') {
      // Never as a flag: it would be kept in shell history.
      if (!ctx.has('password-stdin') || !ctx.io.readStdin) throw invalidInput('Password links need --password-stdin, with the password on stdin.')
      password = (await ctx.io.readStdin()).replace(/\r?\n$/, '')
    }
    const res = await ctx.client.requestJson<{ link: { id: string; expiresAt: number | null }; url: string }>({
      method: 'POST',
      path: await ctx.wsPath(`/dispatch/items/${encodeURIComponent(itemId)}/share-links`),
      body: { access, expiresInDays: days, ...(password !== undefined ? { password } : {}), ...(parsed.emails.length ? { recipients: parsed.emails } : {}) },
    })
    writeSuccess(ctx.io, ctx.mode, {
      data: res.data,
      requestId: res.requestId,
      human: () => `${res.data.url}\nLink ${res.data.link.id}. Shown once: copy it now.`,
    })
    return EXIT_CODES.ok
  }
  if (action === 'revoke') {
    const linkId = requireArg(ctx.args, 2, 'linkId')
    const res = await ctx.client.requestJson({ method: 'POST', path: await ctx.wsPath(`/dispatch/share-links/${encodeURIComponent(linkId)}/revoke`) })
    writeSuccess(ctx.io, ctx.mode, { data: res.data, requestId: res.requestId })
    return EXIT_CODES.ok
  }
  throw invalidInput('Use "postie dispatch share-links list|create|revoke".')
}

/** Runs one `postie dispatch …` command, or returns null when the subcommand is unknown. */
export async function runDispatchCommand(ctx: DispatchCommandContext): Promise<number | null> {
  const sub = ctx.args[0]
  if (sub === 'spaces' && ctx.args[1] === 'list') {
    const res = await ctx.client.requestJson<Array<{ id: string; kind: string; name: string; role: string; usedBytes: number; quotaBytes: number }>>({
      method: 'GET',
      path: await ctx.wsPath('/dispatch/spaces'),
    })
    writeSuccess(ctx.io, ctx.mode, {
      data: res.data,
      nextCursor: res.nextCursor,
      requestId: res.requestId,
      human: () => !res.data.length ? 'No Dispatch spaces.' : res.data.map((space) => `${space.id}  ${space.name} (${space.kind}, ${space.role}) ${formatBytes(space.usedBytes)} of ${formatBytes(space.quotaBytes)}`).join('\n'),
    })
    return EXIT_CODES.ok
  }
  if (sub === 'resolve') {
    const path = requireArg(ctx.args, 1, 'remotePath')
    const res = await resolveRemotePath(ctx, path)
    writeSuccess(ctx.io, ctx.mode, { data: res.data, requestId: res.requestId, human: () => `${res.data.id}  ${res.data.kind}` })
    return EXIT_CODES.ok
  }
  if (sub === 'list') {
    const view = viewFromFlags(ctx)
    const folderId = await resolveFolder(ctx)
    // Search results carry their folder (#508), so show where each one is.
    const label = (item: ItemSummary) => {
      const name = item.kind === 'folder' ? `${item.name}/` : item.name
      return item.path ? `${pathText(item.path).replace(/\/$/, '')}/${name}` : name
    }
    await ctx.list(await ctx.wsPath('/dispatch/items'), { spaceId: ctx.flag('space'), folderId, q: ctx.flag('q'), view }, rows => {
      const items = rows as unknown as ItemSummary[]
      return items.length
        ? items.map((item) => `${item.id}  ${label(item)}${item.kind === 'file' ? `  ${formatBytes(item.sizeBytes)}` : ''}`).join('\n')
        : 'Nothing here.'
    })
    return EXIT_CODES.ok
  }
  if (sub === 'info') return info(ctx)
  if (sub === 'view') {
    const itemId = await itemArgument(ctx, 1)
    const res = await ctx.client.requestJson<{ url: string }>({
      method: 'GET',
      path: await ctx.wsPath(`/dispatch/items/${encodeURIComponent(itemId)}/preview`),
    })
    if (!ctx.agent && ctx.io.isTTY && !ctx.has('no-browser')) ctx.openBrowser(res.data.url)
    writeSuccess(ctx.io, ctx.mode, {
      data: res.data,
      requestId: res.requestId,
      human: () => `${res.data.url}\n(Works for 5 minutes.)`,
    })
    return EXIT_CODES.ok
  }
  if (sub === 'download') return download(ctx)
  if (sub === 'upload') return upload(ctx)
  if (sub === 'create-folder') {
    const name = requireArg(ctx.args, 1, 'name')
    const folderId = await resolveFolder(ctx)
    const res = await ctx.client.requestJson<{ id: string; name: string }>({
      method: 'POST',
      path: await ctx.wsPath('/dispatch/folders'),
      body: { name, ...(ctx.flag('space') ? { spaceId: ctx.flag('space') } : {}), ...(folderId ? { parentId: folderId } : {}) },
    })
    writeSuccess(ctx.io, ctx.mode, { data: res.data, requestId: res.requestId, human: () => `Created ${res.data.name}/ as ${res.data.id}` })
    return EXIT_CODES.ok
  }
  if (sub === 'abort-upload') {
    const sessionId = requireArg(ctx.args, 1, 'sessionId')
    const res = await ctx.client.requestJson({ method: 'POST', path: await ctx.wsPath(`/dispatch/uploads/${encodeURIComponent(sessionId)}/abort`) })
    writeSuccess(ctx.io, ctx.mode, { data: res.data, requestId: res.requestId })
    return EXIT_CODES.ok
  }
  if (sub === 'trash') return bulk(ctx, 'trash')
  if (sub === 'restore') return bulk(ctx, 'restore')
  if (sub === 'share-links') return share(ctx)
  return null
}
