import { validRecipientLists } from '@postie-internal/client/validation'
import { Blocked, previewFailure, previewSend } from './preview.ts'
import { doctor } from './doctor.ts'
import { listReader, prepareList } from './lists.ts'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { API_OPERATIONS, type ApiOperationId } from '@postie-internal/client/contract'
import { define, type CommandSpec, shortUsage, validate, suggestion } from './definition.ts'
import { completion, candidates } from './completion.ts'
import { quote, clean } from '@postie-internal/cli-common/terminal'
import { formatHelp } from './help.ts'
import { tryOpenBrowser } from '@postie-internal/cli-common/browser'
import { CliError, EXIT_CODES, invalidInput } from '@postie-internal/cli-common/errors'
import { DISPATCH_COMMANDS, runDispatchCommand } from './dispatch.ts'
import { PostieHttpClient } from '@postie-internal/client/http'
import { defaultIo, isAgentMode, resolveOutputMode, writeError, writeSuccess, type CliIo } from '@postie-internal/cli-common/output'
import {
  DEFAULT_API_URL,
  defaultProfilesPath,
  loadProfiles,
  normalizeApiUrl,
  resolveAuth,
  saveProfiles,
  validateProfileName,
} from '@postie-internal/client/profiles'
import {
  defaultClientIdForApiUrl,
  jwtExpiresAtMs,
  pollDeviceToken,
  refreshSessionToken,
  requestDeviceAuthorization,
} from '@postie-internal/client/workos-auth'

declare const __POSTIE_CLI_VERSION__: string | undefined

export function cliVersion(): string {
  return typeof __POSTIE_CLI_VERSION__ === 'string' ? __POSTIE_CLI_VERSION__ : '0.9.0'
}

const MIME_BY_EXT: Record<string, string> = {
  '.pdf': 'application/pdf',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.txt': 'text/plain',
  '.md': 'text/markdown',
  '.csv': 'text/csv',
  '.json': 'application/json',
  '.html': 'text/html',
  '.htm': 'text/html',
  '.xml': 'application/xml',
  '.zip': 'application/zip',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
}

export function guessMimeType(filePath: string): string {
  return MIME_BY_EXT[extname(filePath).toLowerCase()] ?? 'application/octet-stream'
}

/**
 * Single source of truth mapping every non-session /v1 API operation to its CLI command.
 * Tested by `tests/cli-contract.test.ts` so the CLI and API contract cannot drift.
 */
export const OPERATION_COMMANDS: Record<Exclude<ApiOperationId, 'signOut'>, CommandSpec> = {
  getHealth: define({ command: 'health', operationId: 'getHealth', summary: 'Check that the Postie API is answering.' }),
  getMe: define({ command: 'me', operationId: 'getMe', summary: 'Show who is calling, with which credential and permissions.' }),
  listWorkspaces: define({ command: 'workspaces list', operationId: 'listWorkspaces', summary: 'List workspaces this credential can use.', optional: ['limit', 'cursor'] }),
  getMailCapabilities: define({ command: 'capabilities', operationId: 'getMailCapabilities', summary: 'Show what this credential can read, write and send.' }),
  listMailboxes: define({ command: 'mail mailboxes list', operationId: 'listMailboxes', summary: 'List readable mailboxes in a workspace.' }),
  listMessages: define({ command: 'mail messages list', operationId: 'listMessages', summary: 'List or search messages in a mailbox.', required: ['mailbox'], optional: ['folder', 'label-id', 'label-scope', 'thread-id', 'q', 'limit', 'cursor'] }),
  getMessage: define({ command: 'mail messages get', operationId: 'getMessage', summary: 'Read one message body, recipients and attachments.', args: ['messageId'] }),
  getMessageBatch: define({ command: 'mail messages batch-get', operationId: 'getMessageBatch', summary: 'Read up to 25 messages at once, as originals where Postie kept them.', args: ['messageId...'] }),
  getAttachment: define({ command: 'mail messages attachment download', operationId: 'getAttachment', summary: 'Download one message attachment.', args: ['messageId', 'attachmentId'], required: ['out'], optional: ['disposition'] }),
  getReplyContext: define({ command: 'mail messages reply-context', operationId: 'getReplyContext', summary: 'Resolve reply, reply-all or forward recipients and quote.', args: ['messageId'], optional: ['mode'] }),
  deleteMessageForever: define({ command: 'mail messages delete-forever', operationId: 'deleteMessageForever', summary: 'Permanently delete a message already in Trash.', args: ['messageId'], required: ['confirm', 'yes'] }),
  listLabels: define({ command: 'mail labels list', operationId: 'listLabels', summary: 'List labels in a mailbox.', required: ['mailbox'] }),
  listSignatures: define({ command: 'mail signatures list', operationId: 'listSignatures', summary: 'List signatures configured on a mailbox (ID, name, preview, defaults).', required: ['mailbox'] }),
  listRecipients: define({ command: 'mail recipients list', operationId: 'listRecipients', summary: 'Suggest recipient addresses.', optional: ['q', 'limit'] }),
  listOutbox: define({ command: 'mail outbox list', operationId: 'listOutbox', summary: 'List pending undo-sends and failed outbound messages.', optional: ['mailbox', 'limit'] }),
  getOutboxItem: define({ command: 'mail outbox get', operationId: 'getOutboxItem', summary: 'Read one pending or failed outbound message.', args: ['outboxId'] }),
  retryFailedOutbound: define({ command: 'mail outbox retry', operationId: 'retryFailedOutbound', summary: 'Retry a failed outbound message in place.', args: ['outboxId'] }),
  runMailActions: define({ command: 'mail actions run', operationId: 'runMailActions', summary: 'Run a state or folder action on messages or threads.', required: ['action'], optional: ['mailbox', 'message', 'thread', 'targets-json', 'label-id', 'source-label-id'] }),
  undoMailAction: define({ command: 'mail actions undo', operationId: 'undoMailAction', summary: 'Undo a recent bulk mail action.', args: ['undoToken'] }),
  markAllMailRead: define({ command: 'mail actions mark-all-read', operationId: 'markAllMailRead', summary: 'Mark matching unread messages in a mailbox as read.', required: ['mailbox'], optional: ['folder', 'label-id', 'q'] }),
  snoozeMail: define({ command: 'mail actions snooze', operationId: 'snoozeMail', summary: 'Snooze one or more conversations until a future timestamp.', required: ['until'], optional: ['mailbox', 'message', 'thread', 'targets-json'] }),
  unsnoozeMail: define({ command: 'mail actions unsnooze', operationId: 'unsnoozeMail', summary: 'Return snoozed conversations to the inbox immediately.', optional: ['mailbox', 'message', 'thread', 'targets-json'] }),
  listDrafts: define({ command: 'mail drafts list', operationId: 'listDrafts', summary: 'List drafts authored by this caller.', optional: ['mailbox'] }),
  getDraft: define({ command: 'mail drafts get', operationId: 'getDraft', summary: 'Read one draft including attachment metadata.', args: ['draftId'] }),
  saveDraft: define({ command: 'mail drafts save', operationId: 'saveDraft', summary: 'Create or update a draft. Use --plain for text only.', required: ['mailbox'], optional: ['id', 'revision', 'from', 'to', 'cc', 'bcc', 'subject', 'body', 'body-file', 'body-html', 'body-html-file', 'signature', 'reply-to', 'forward-of', 'forward-source-mailbox', 'quote-include-attachments', 'plain'] }),
  discardDraft: define({ command: 'mail drafts discard', operationId: 'discardDraft', summary: 'Discard a draft and delete its attachments.', args: ['draftId'] }),
  addDraftAttachment: define({ command: 'mail drafts attachments add', operationId: 'addDraftAttachment', summary: 'Attach a local file to a draft.', args: ['draftId'], required: ['file'], optional: ['filename', 'image-size', 'mime-type'] }),
  getDraftAttachment: define({ command: 'mail drafts attachments get', operationId: 'getDraftAttachment', summary: 'Download one attachment from a draft.', args: ['draftId', 'attachmentId'], required: ['out'] }),
  removeDraftAttachment: define({ command: 'mail drafts attachments remove', operationId: 'removeDraftAttachment', summary: 'Remove an attachment from a draft.', args: ['draftId', 'attachmentId'] }),
  previewCompose: define({ command: 'mail compose preview', operationId: 'previewCompose', summary: 'Evaluate outgoing mail rules before sending.', required: ['mailbox', 'from'], optional: ['to', 'cc', 'bcc'] }),
  sendMail: define({ command: 'mail send', operationId: 'sendMail', summary: 'Preview with --dry-run or send with --yes and retry protection.', required: ['yes', 'mailbox', 'from'], optional: ['to', 'cc', 'bcc', 'subject', 'body', 'body-file', 'body-html', 'body-html-file', 'reply-to', 'forward-of', 'forward-source-mailbox', 'quote-include-attachments', 'draft-id', 'draft-version', 'attach', 'signature', 'plain', 'operation-id', 'immediate'] }),
  getSendStatus: define({ command: 'mail sends get', operationId: 'getSendStatus', summary: 'Check status of an idempotent send operation.', args: ['operationId'] }),
  cancelPendingSend: define({ command: 'mail sends cancel', operationId: 'cancelPendingSend', summary: 'Cancel a pending undo-send before dispatch.', args: ['operationId'] }),
  ...DISPATCH_COMMANDS,
}

export const LOCAL_COMMANDS: readonly CommandSpec[] = [
  define({ command: 'doctor', summary: 'Check configuration, sign-in, workspace and product access without printing private data.' }),
  define({ command: 'auth login', summary: 'Sign in interactively with WorkOS device login (browser + MFA).', optional: ['client-id', 'no-browser'] }),
  define({ command: 'auth import', summary: 'Save an API key from stdin into a local profile (0600).', required: ['token-stdin', 'profile'] }),
  define({ command: 'auth status', summary: 'Show active auth source and /v1/me caller details.' }),
  define({ command: 'auth list', summary: 'List saved local profiles (never prints tokens); --check tries each one.', optional: ['check'] }),
  define({ command: 'auth use', summary: 'Switch the active local profile (and optionally set its default workspace).', args: ['profile'] }),
  define({ command: 'auth logout', summary: 'Sign out a session profile (/v1/auth/sign-out) and remove the saved profile.' }),
  define({ command: 'completion', summary: 'Generate a shell completion script.', args: ['shell'] }),
  define({ command: 'schema', summary: 'Show machine-readable /v1 operations and CLI command map.', optional: ['remote'] }),
]

// Uploads use three operations behind one command; list each command once.
export const ALL_COMMANDS: readonly CommandSpec[] = [
  ...LOCAL_COMMANDS,
  ...Object.values(OPERATION_COMMANDS).filter((spec, index, all) => all.findIndex((other) => other.command === spec.command) === index),
]

interface ParsedArgs {
  positionals: string[]
  flags: Map<string, string[]>
  booleans: Set<string>
}

const VALUE_FLAGS = new Set(['env', ...ALL_COMMANDS.flatMap(spec => spec.options.filter(o => o.value).flatMap(o => [o.name, ...o.aliases]))])
const BOOLEAN_FLAGS = new Set(ALL_COMMANDS.flatMap(spec => spec.options.filter(o => !o.value).flatMap(o => [o.name, ...o.aliases])))

/**
 * The commands a list of words asks about (#508): the longest leading words
 * that name one or more commands, so "dispatch upload ./a.txt" finds
 * "dispatch upload". Null when nothing matches.
 */
export function commandsFor(words: readonly string[]): { topic: string; commands: CommandSpec[] } | null {
  for (let length = words.length; length > 0; length -= 1) {
    const wanted = words.slice(0, length)
    const commands = ALL_COMMANDS.filter((spec) => {
      const parts = spec.command.split(' ')
      return wanted.every((word, index) => parts[index] === word)
    })
    if (commands.length) return { topic: wanted.join(' '), commands }
  }
  return null
}

function unknownCommand(words: string[]): CliError {
  const parent = commandsFor(words)?.topic ?? ''
  const depth = parent ? parent.split(' ').length : 0
  const candidates = ALL_COMMANDS.filter(s => !parent || s.command.startsWith(parent + ' ')).map(s => s.command.split(' ')[depth])
  const word = words[depth]
  return invalidInput(`Unknown command "${word}".${suggestion(word, candidates)} Run "postie${parent ? ' ' + parent : ''} --help" to list commands.`)
}

export function parseArgv(argv: readonly string[]): ParsedArgs {
  const positionals: string[] = []
  const flags = new Map<string, string[]>()
  const booleans = new Set<string>()

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--') {
      if (argv.slice(i+1).some(value => value === '--dry-run' || value.startsWith('--dry-run=')))
        throw invalidInput('Put --dry-run before the end of options.')
      positionals.push(...argv.slice(i + 1))
      break
    }
    if (arg.startsWith('--')) {
      const eq = arg.indexOf('=')
      const name = eq === -1 ? arg.slice(2) : arg.slice(2, eq)
      if (name === 'dry-run' && eq !== -1) throw invalidInput('Use --dry-run without a value.')
      if (BOOLEAN_FLAGS.has(name)) {
        if (eq !== -1) {
          const val = arg.slice(eq + 1).toLowerCase()
          if (val === 'true' || val === '1') booleans.add(name)
          else if (val !== 'false' && val !== '0') throw invalidInput(`Invalid boolean value for --${name}: ${val}`)
        } else {
          booleans.add(name)
        }
        continue
      }
      if (VALUE_FLAGS.has(name)) {
        if (eq === -1 && (argv[i + 1] === '--help' || argv[i + 1] === '-h')) continue
        const value = eq === -1 ? argv[++i] : arg.slice(eq + 1)
        if (value === undefined || (eq === -1 && value.startsWith('--'))) throw invalidInput(`Flag --${name} requires a value.`)
        const list = flags.get(name) ?? []
        list.push(value)
        flags.set(name, list)
        continue
      }
      const choices = commandsFor(positionals)?.commands ?? ALL_COMMANDS
      throw invalidInput(`Unknown flag: --${name}.${suggestion(name, choices.flatMap(s => s.options.map(o => o.name)), '--')}`)
    }
    if (arg === '-h') {
      booleans.add('h')
      continue
    }
    if (arg === '-V') {
      booleans.add('V')
      continue
    }
    if (arg.startsWith('-')) {
      throw invalidInput(`Unknown flag: ${arg}`)
    }
    positionals.push(arg)
  }

  return { positionals, flags, booleans }
}

function flagOne(parsed: ParsedArgs, name: string): string | undefined {
  const values = parsed.flags.get(name)
  return values?.length ? values[values.length - 1] : undefined
}

function flagAll(parsed: ParsedArgs, name: string): string[] {
  return parsed.flags.get(name) ?? []
}

function flagInt(parsed: ParsedArgs, name: string): number | undefined {
  const raw = flagOne(parsed, name)
  if (raw === undefined) return undefined
  const num = Number(raw)
  if (!Number.isInteger(num)) throw invalidInput(`--${name} must be an integer (got "${raw}").`)
  return num
}

function requireFlag(parsed: ParsedArgs, name: string): string {
  const value = flagOne(parsed, name)
  if (!value) throw invalidInput(`Missing required flag --${name}.`)
  return value
}

function requirePositional(args: readonly string[], index: number, label: string): string {
  const value = args[index]
  if (!value) throw invalidInput(`Missing required argument <${label}>.`)
  return value
}

function parseEpochMs(raw: string, flagName: string): number {
  if (/^\d+$/.test(raw.trim())) {
    const num = Number(raw.trim())
    if (Number.isSafeInteger(num) && num > 0) return num
  }
  const parsed = Date.parse(raw)
  if (Number.isFinite(parsed)) return parsed
  throw invalidInput(`--${flagName} must be epoch milliseconds or an ISO-8601 timestamp (got "${raw}").`)
}

function buildTargets(parsed: ParsedArgs): Array<{ mailboxId: string; messageId?: string; threadId?: string }> {
  const json = flagOne(parsed, 'targets-json')
  if (json) {
    let parsedJson: unknown
    try {
      parsedJson = JSON.parse(json)
    } catch {
      throw invalidInput('--targets-json must be valid JSON.')
    }
    if (!Array.isArray(parsedJson) || !parsedJson.length) {
      throw invalidInput('--targets-json must be a non-empty array of targets.')
    }
    return parsedJson as Array<{ mailboxId: string; messageId?: string; threadId?: string }>
  }
  const mailboxId = requireFlag(parsed, 'mailbox')
  const messages = flagAll(parsed, 'message')
  const threads = flagAll(parsed, 'thread')
  if (!messages.length && !threads.length) {
    throw invalidInput('Pass at least one --message <id> or --thread <id> (or --targets-json).')
  }
  return [
    ...messages.map((messageId) => ({ mailboxId, messageId })),
    ...threads.map((threadId) => ({ mailboxId, threadId })),
  ]
}

function unescapeInlineNewlines(text: string): string {
  return text.replace(/\r\n/g, '\n').replace(/\\r\\n/g, '\n').replace(/\\n/g, '\n')
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

export function plainTextToHtml(text: string): string {
  const normalized = text.replace(/\r\n/g, '\n').trim()
  if (!normalized) return ''
  return normalized
    .split(/\n{2,}/)
    .map((paragraph) => `<p>${escapeHtml(paragraph).replace(/\n/g, '<br>')}</p>`)
    .join('\n')
}

async function readTextSource(pathOrDash: string, io: CliIo): Promise<string> {
  if (pathOrDash === '-') {
    return io.readStdin ? await io.readStdin() : ''
  }
  return readFileSync(pathOrDash, 'utf8')
}

async function resolveMessageBody(parsed: ParsedArgs, io: CliIo): Promise<{ bodyText: string; bodyHtml?: string }> {
  const plain = parsed.booleans.has('plain')
  const bodyFile = flagOne(parsed, 'body-file')
  const bodyHtmlFile = flagOne(parsed, 'body-html-file')
  const inlineBody = flagOne(parsed, 'body') ?? flagOne(parsed, 'body-text')
  const inlineHtml = flagOne(parsed, 'body-html')

  if (bodyFile === '-' && bodyHtmlFile === '-') {
    throw invalidInput('Cannot read both --body-file and --body-html-file from stdin ("-").')
  }
  if (plain && (inlineHtml !== undefined || bodyHtmlFile !== undefined)) {
    throw invalidInput('Cannot combine --plain with --body-html or --body-html-file.')
  }

  const bodyText =
    bodyFile !== undefined
      ? (await readTextSource(bodyFile, io)).replace(/\r\n/g, '\n')
      : inlineBody !== undefined
        ? unescapeInlineNewlines(inlineBody)
        : ''

  const explicitHtml =
    bodyHtmlFile !== undefined
      ? await readTextSource(bodyHtmlFile, io)
      : inlineHtml

  if (plain) {
    return { bodyText }
  }
  if (explicitHtml !== undefined) {
    return { bodyText, bodyHtml: explicitHtml }
  }
  const generatedHtml = plainTextToHtml(bodyText)
  return generatedHtml ? { bodyText, bodyHtml: generatedHtml } : { bodyText }
}

/** Tries one saved profile against its own server with GET /v1/me (#508). Never prints the token. */
async function checkProfile(input: {
  name: string
  item: { kind?: 'api_key' | 'session'; token: string; refreshToken?: string; clientId?: string; apiUrl: string }
  configPath: string
  timeoutMs: number | undefined
  options: RunCliOptions
}): Promise<{ status: 'ok' | 'expired' | 'rejected' | 'unreachable'; message: string | null }> {
  const { name, item, configPath, timeoutMs, options } = input
  const session = item.kind === 'session'
  let token = item.token
  let refreshToken = item.refreshToken
  const renew = session && item.refreshToken && item.clientId
    ? async () => {
        const renewed = await renewSession({
          configPath, profileName: name, clientId: item.clientId!, refreshToken: refreshToken!, staleToken: token,
          workosOrigin: options.workosOrigin, timeoutMs, fetchImpl: options.fetchImpl, now: options.now,
        })
        token = renewed.accessToken
        refreshToken = renewed.refreshToken
        return renewed.accessToken
      }
    : undefined
  try {
    const exp = session ? jwtExpiresAtMs(token) : null
    if (renew && exp !== null && exp - (options.now ?? Date.now)() <= 60_000) await renew()
    const client = new PostieHttpClient({
      apiUrl: normalizeApiUrl(item.apiUrl),
      token,
      timeoutMs,
      fetchImpl: options.fetchImpl,
      sleep: options.sleep,
      userAgent: `postie-cli/${cliVersion()}`,
      refreshToken: renew,
    })
    await client.requestJson({ method: 'GET', path: '/v1/me' })
    return { status: 'ok', message: null }
  } catch (error) {
    const cliError = error instanceof CliError ? error : null
    if (cliError?.code === 'unauthenticated') {
      return session
        ? { status: 'expired', message: `sign in again with "postie auth login --api-url ${item.apiUrl} --profile ${name}"` }
        : { status: 'rejected', message: 'the server no longer accepts this API key' }
    }
    return { status: 'unreachable', message: cliError?.message ?? (error instanceof Error ? error.message : String(error)) }
  }
}

/**
 * Renews a saved session (#508). WorkOS gives a new refresh token on every
 * renewal, so two commands renewing at once would otherwise leave the second
 * with a refresh token the first just replaced. The saved profile is read
 * again first, and again after a refusal: a newer sign-in saved by another
 * command is used instead of failing.
 */
export async function renewSession(options: {
  configPath: string
  profileName: string
  clientId: string
  /** The refresh token this command started with. */
  refreshToken: string
  /** The access token this command started with. */
  staleToken: string | null
  workosOrigin?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
  now?: () => number
}): Promise<{ accessToken: string; refreshToken: string }> {
  const now = options.now ?? Date.now
  const newerSaved = () => {
    const saved = loadProfiles(options.configPath).profiles[options.profileName]
    if (!saved || saved.kind !== 'session' || !saved.token || saved.token === options.staleToken) return null
    const exp = jwtExpiresAtMs(saved.token)
    if (exp !== null && exp - now() <= 60_000) return null
    return { accessToken: saved.token, refreshToken: saved.refreshToken ?? options.refreshToken }
  }
  const already = newerSaved()
  if (already) return already
  const latestRefresh = loadProfiles(options.configPath).profiles[options.profileName]?.refreshToken ?? options.refreshToken
  let refreshed: Awaited<ReturnType<typeof refreshSessionToken>>
  try {
    refreshed = await refreshSessionToken({
      clientId: options.clientId,
      refreshToken: latestRefresh,
      workosOrigin: options.workosOrigin,
      timeoutMs: options.timeoutMs,
      fetchImpl: options.fetchImpl,
    })
  } catch (error) {
    const meanwhile = newerSaved()
    if (meanwhile) return meanwhile
    if (error instanceof CliError && error.code === 'unauthenticated') {
      const apiUrl = loadProfiles(options.configPath).profiles[options.profileName]?.apiUrl ?? DEFAULT_API_URL
      throw new CliError({
        code: error.code,
        message: error.message.replace('Run "postie auth login"', `Run "postie auth login --api-url ${apiUrl} --profile ${options.profileName}"`),
        exitCode: error.exitCode,
        retryable: false,
      })
    }
    throw error
  }
  const store = loadProfiles(options.configPath)
  const current = store.profiles[options.profileName]
  const nextRefresh = refreshed.refreshToken ?? latestRefresh
  if (current) {
    current.token = refreshed.accessToken
    current.refreshToken = nextRefresh
    current.updatedAt = new Date().toISOString()
    saveProfiles(store, options.configPath)
  }
  return { accessToken: refreshed.accessToken, refreshToken: nextRefresh }
}

export interface RunCliOptions {
  io?: CliIo
  env?: Record<string, string | undefined>
  configPath?: string
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  workosOrigin?: string
  openBrowser?: (url: string) => void
  /** Ctrl+C handling for long transfers; tests pass their own. */
  onInterrupt?: (handler: () => void) => () => void
}

export async function runCli(argv: readonly string[], options: RunCliOptions = {}): Promise<number> {
  const io = { ...(options.io ?? defaultIo()) }
  const env = options.env ?? process.env
  const configPath = options.configPath ?? defaultProfilesPath(env)

  if (argv[0] === '__complete') {
    io.stdout(candidates(argv.slice(1), ALL_COMMANDS).join('\n') + '\n')
    return EXIT_CODES.ok
  }
  let parsed: ParsedArgs
  const earlyStream = argv.some(v => ['--jsonl', '--jsonl=true', '--jsonl=1'].includes(v))
  const wantsJsonEarly = earlyStream || argv.includes('--json')
  const fallbackMode = resolveOutputMode({ json: wantsJsonEarly, env, isTTY: io.isTTY })

  try {
    parsed = parseArgv(argv)
  } catch (err) {
    const cliErr = err instanceof CliError ? err : new CliError({ code: 'invalid_request', message: String(err), exitCode: EXIT_CODES.invalidInput })
    if (argv.some(arg => arg === '--dry-run' || arg.startsWith('--dry-run='))) return previewFailure(io, fallbackMode, cliErr)
    writeError(earlyStream ? { ...io, stdout: io.stderr } : io, fallbackMode, cliErr)
    return cliErr.exitCode
  }

  const found = commandsFor(parsed.positionals)
  const operation = found?.commands.find(spec => spec.command === found.topic)
  const stream = parsed.booleans.has('jsonl')
  const mode = resolveOutputMode({ json: stream || parsed.booleans.has('json'), env, isTTY: io.isTTY })
  const agent = isAgentMode({ json: parsed.booleans.has('json'), env, isTTY: io.isTTY })

  try {
    if (parsed.booleans.has('version') || parsed.booleans.has('V')) {
      writeSuccess(io, mode, {
        data: { name: 'postie-cli', version: cliVersion() },
        human: () => `postie ${cliVersion()}`,
      })
      return EXIT_CODES.ok
    }

    const wantsHelp = parsed.booleans.has('help') || parsed.booleans.has('h')
    const isGroup = found && !operation && found.topic === parsed.positionals.join(' ')
    if (found && (isGroup || (wantsHelp && operation))) {
      writeSuccess(io, mode, {
        data: { name: 'postie-cli', version: cliVersion(), topic: found.topic, commands: found.commands },
        human: () => formatHelp(found.topic, found.commands, cliVersion()),
      })
      return EXIT_CODES.ok
    }
    if (wantsHelp && parsed.positionals.length) {
      throw unknownCommand(parsed.positionals)
    }

    if (wantsHelp || parsed.positionals.length === 0) {
      writeSuccess(io, mode, {
        data: {
          name: 'postie-cli',
          version: cliVersion(),
          exitCodes: EXIT_CODES,
          commands: ALL_COMMANDS,
        },
        human: () => formatHelp('', ALL_COMMANDS, cliVersion()),
      })
      return EXIT_CODES.ok
    }

    if (!operation) throw unknownCommand(parsed.positionals)
    validate(operation, parsed)
    const resumePage = prepareList(operation, parsed.flags, parsed.booleans.has('all'))
    io.command = operation.command
    io.nextPage = (cursor, resume) => {
      const filters = [...parsed.flags].filter(([key]) => key !== 'cursor' && key !== 'resume')
        .flatMap(([key, list]) => list.map(value => '--' + key + '=' + quote(value)))
      const switches = [...parsed.booleans].filter(key => key !== 'json').map(key => '--' + key)
      return ['postie', operation.command, ...switches, ...filters, (resume ? '--resume=' : '--cursor=') + quote(cursor)].join(' ')
    }
    if (operation.command === 'completion') {
      io.stdout(completion(parsed.positionals[1]))
      return EXIT_CODES.ok
    }

    const [cmd, sub, sub2, ...rest] = parsed.positionals
    const timeoutMs = flagInt(parsed, 'timeout')
    if (timeoutMs !== undefined && timeoutMs <= 0) {
      throw invalidInput('--timeout must be a positive integer in milliseconds.')
    }

    if (flagOne(parsed, 'env') !== undefined) {
      throw invalidInput(
        `--env has been removed. Profiles choose the server: use --profile <name>, or sign in with ` +
          `postie auth login --api-url <url>.`,
      )
    }
    const explicitApiUrl = flagOne(parsed, 'api-url')

    // --- Local auth commands that do not require an existing profile ---
    if (cmd === 'auth' && sub !== 'status') {
      if (sub === 'login') {
        if (env.POSTIE_MODE === 'agent') {
          throw new CliError({
            code: 'interactive_login_disabled',
            message: 'Interactive login is disabled in agent mode (POSTIE_MODE=agent). Set POSTIE_API_TOKEN or run "postie auth import --token-stdin --profile <name>".',
            exitCode: EXIT_CODES.invalidInput,
            retryable: false,
          })
        }
        const apiUrl = normalizeApiUrl(explicitApiUrl ?? env.POSTIE_API_URL ?? DEFAULT_API_URL)
        const clientId = flagOne(parsed, 'client-id') ?? env.POSTIE_CLIENT_ID ?? defaultClientIdForApiUrl(apiUrl)
        if (!clientId) {
          throw invalidInput(`No default WorkOS client ID is known for ${apiUrl}. Pass --client-id <id> or set POSTIE_CLIENT_ID.`)
        }
        const profileName = validateProfileName(flagOne(parsed, 'profile') ?? 'default')
        const workspaceId = flagOne(parsed, 'workspace') ?? env.POSTIE_WORKSPACE_ID

        const device = await requestDeviceAuthorization({
          clientId,
          workosOrigin: options.workosOrigin,
          timeoutMs,
          fetchImpl: options.fetchImpl,
        })
        const verifyUrl = device.verification_uri_complete ?? device.verification_uri
        io.stderr(`Open this URL to sign in to Postie:\n  ${verifyUrl}\nCode: ${device.user_code}\nWaiting for approval…\n`)
        if (!parsed.booleans.has('no-browser') && io.isTTY) {
          const openFn = options.openBrowser ?? tryOpenBrowser
          openFn(verifyUrl)
        }

        const tokens = await pollDeviceToken({
          clientId,
          deviceCode: device.device_code,
          expiresInSeconds: device.expires_in,
          intervalSeconds: device.interval,
          workosOrigin: options.workosOrigin,
          timeoutMs,
          fetchImpl: options.fetchImpl,
          sleep: options.sleep,
          now: options.now,
        })

        const displayName = [tokens.user?.firstName, tokens.user?.lastName].filter(Boolean).join(' ').trim() || undefined
        const store = loadProfiles(configPath)
        store.profiles[profileName] = {
          kind: 'session',
          token: tokens.accessToken,
          ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
          clientId,
          apiUrl,
          ...(workspaceId ? { workspaceId } : {}),
          ...(tokens.user ? { user: { id: tokens.user.id, email: tokens.user.email, ...(displayName ? { displayName } : {}) } } : {}),
          updatedAt: new Date().toISOString(),
        }
        store.activeProfile = profileName
        saveProfiles(store, configPath)

        writeSuccess(io, mode, {
          data: {
            kind: 'session',
            profile: profileName,
            apiUrl,
            workspaceId: workspaceId ?? null,
            user: store.profiles[profileName].user ?? null,
            active: true,
            configPath,
          },
          human: () => `Signed in${tokens.user?.email ? ` as ${tokens.user.email}` : ''} and saved profile "${profileName}" (${apiUrl}).`,
        })
        return EXIT_CODES.ok
      }

      if (sub === 'import') {
        if (!parsed.booleans.has('token-stdin')) {
          throw invalidInput('Pass --token-stdin and pipe the API key on stdin so tokens never appear in shell history.')
        }
        const profileName = validateProfileName(requireFlag(parsed, 'profile'))
        const rawToken = io.readStdin ? (await io.readStdin()).trim() : ''
        if (!rawToken) throw invalidInput('No token received on stdin.')
        const apiUrl = normalizeApiUrl(explicitApiUrl ?? env.POSTIE_API_URL ?? DEFAULT_API_URL)
        const workspaceId = flagOne(parsed, 'workspace') ?? env.POSTIE_WORKSPACE_ID
        const store = loadProfiles(configPath)
        store.profiles[profileName] = {
          kind: 'api_key',
          token: rawToken,
          apiUrl,
          ...(workspaceId ? { workspaceId } : {}),
          updatedAt: new Date().toISOString(),
        }
        store.activeProfile = profileName
        saveProfiles(store, configPath)
        writeSuccess(io, mode, {
          data: { kind: 'api_key', profile: profileName, apiUrl, workspaceId: workspaceId ?? null, active: true, configPath },
          human: () => `Saved API key profile "${profileName}" (${apiUrl}) and set it active.`,
        })
        return EXIT_CODES.ok
      }

      if (sub === 'list') {
        const store = loadProfiles(configPath)
        const profiles = Object.entries(store.profiles).map(([name, item]) => ({
          name,
          kind: item.kind ?? 'api_key',
          apiUrl: item.apiUrl,
          workspaceId: item.workspaceId ?? null,
          user: item.user?.email ?? null,
          active: store.activeProfile === name,
          updatedAt: item.updatedAt,
        }))
        // --check (#508): try each profile against its own server, one at a time.
        const checks = new Map<string, { status: 'ok' | 'expired' | 'rejected' | 'unreachable'; message: string | null }>()
        if (parsed.booleans.has('check')) {
          for (const [name, item] of Object.entries(store.profiles)) {
            checks.set(name, await checkProfile({ name, item, configPath, timeoutMs, options }))
          }
        }
        const rows = profiles.map((p) => (checks.has(p.name) ? { ...p, check: checks.get(p.name)! } : p))
        const checkText = (name: string) => {
          const check = checks.get(name)
          if (!check) return ''
          return check.status === 'ok' ? '  ok' : `  ${check.status.toUpperCase()}${check.message ? `: ${check.message}` : ''}`
        }
        writeSuccess(io, mode, {
          data: { activeProfile: store.activeProfile, profiles: rows },
          human: () =>
            profiles.length
              ? profiles.map((p) => `${p.active ? '*' : ' '} ${p.name}  [${p.kind}]  ${p.apiUrl}${p.user ? `  ${p.user}` : ''}${p.workspaceId ? `  workspace=${p.workspaceId}` : ''}${checkText(p.name)}`).join('\n')
              : 'No saved profiles.',
        })
        return EXIT_CODES.ok
      }

      if (sub === 'use') {
        const name = validateProfileName(requirePositional([sub2, ...rest].filter(Boolean) as string[], 0, 'profile'))
        const store = loadProfiles(configPath)
        if (!store.profiles[name]) throw invalidInput(`Profile "${name}" does not exist.`)
        store.activeProfile = name
        const workspaceOverride = flagOne(parsed, 'workspace')
        if (workspaceOverride) {
          store.profiles[name].workspaceId = workspaceOverride
          store.profiles[name].updatedAt = new Date().toISOString()
        }
        saveProfiles(store, configPath)
        writeSuccess(io, mode, {
          data: { activeProfile: name, kind: store.profiles[name].kind ?? 'api_key', apiUrl: store.profiles[name].apiUrl, workspaceId: store.profiles[name].workspaceId ?? null },
          human: () => `Switched active profile to "${name}".`,
        })
        return EXIT_CODES.ok
      }

      if (sub === 'logout') {
        const store = loadProfiles(configPath)
        const target = flagOne(parsed, 'profile') ?? store.activeProfile
        if (!target) throw invalidInput('No active profile to remove. Pass --profile <name>.')
        const name = validateProfileName(target)
        const existing = store.profiles[name]
        if (!existing) throw invalidInput(`Profile "${name}" does not exist.`)
        let sessionSignedOut = false
        if (existing.kind === 'session' && existing.token) {
          try {
            const logoutClient = new PostieHttpClient({
              apiUrl: existing.apiUrl,
              token: existing.token,
              timeoutMs,
              fetchImpl: options.fetchImpl,
              sleep: options.sleep,
              userAgent: `postie-cli/${cliVersion()}`,
            })
            await logoutClient.requestJson({ method: 'POST', path: '/v1/auth/sign-out' })
            sessionSignedOut = true
          } catch {
            // Best-effort remote sign-out; always remove local credentials.
          }
        }
        delete store.profiles[name]
        if (store.activeProfile === name) {
          store.activeProfile = Object.keys(store.profiles)[0] ?? null
        }
        saveProfiles(store, configPath)
        writeSuccess(io, mode, {
          data: { removed: name, kind: existing.kind ?? 'api_key', sessionSignedOut, activeProfile: store.activeProfile },
          human: () =>
            existing.kind === 'session'
              ? `Signed out and removed session profile "${name}".`
              : `Removed API key profile "${name}". (Revoke the key in Postie ID or Admin to invalidate it.)`,
        })
        return EXIT_CODES.ok
      }

      throw invalidInput(`Unknown auth subcommand: ${sub ?? '(none)'}. Use login, import, status, list, use, or logout.`)
    }

    if (cmd === 'schema' && !parsed.booleans.has('remote')) {
      const operations = API_OPERATIONS.map(op => ({
        operationId: op.operationId,
        method: op.method,
        path: op.path,
        permission: op.permission,
        summary: op.summary,
        cliCommand: op.operationId === 'signOut' ? null : OPERATION_COMMANDS[op.operationId].command,
      }))
      // Preserve the configured server when possible. Offline discovery also
      // works with a damaged profile file, without renewing a session.
      let apiUrl: string | null
      try {
        apiUrl = resolveAuth({ profile: flagOne(parsed, 'profile'), apiUrl: explicitApiUrl, env, configPath }).apiUrl
      } catch {
        apiUrl = null
      }
      writeSuccess(io, mode, { data: { cliVersion: cliVersion(), apiUrl, operations } })
      return EXIT_CODES.ok
    }

    const setup = async () => {
      const diagnosing = cmd === 'doctor'
      const requestTimeout = diagnosing ? Math.min(timeoutMs ?? 5000, 10000) : timeoutMs
      const auth = resolveAuth({
        profile: flagOne(parsed, 'profile'),
        apiUrl: explicitApiUrl,
        workspace: flagOne(parsed, 'workspace'),
        env,
        configPath,
      })

      let refreshed = false
      const persistRefreshedSession = async (): Promise<string | null> => {
        if (diagnosing && refreshed) return null
        refreshed = true
        if (auth.kind !== 'session' || !auth.refreshToken || !auth.clientId || !auth.profileName) return null
        const renewed = await renewSession({
          configPath,
          profileName: auth.profileName,
          clientId: auth.clientId,
          refreshToken: auth.refreshToken,
          staleToken: auth.token,
          workosOrigin: options.workosOrigin,
          timeoutMs: requestTimeout,
          fetchImpl: options.fetchImpl,
          now: options.now,
        })
        auth.token = renewed.accessToken
        auth.refreshToken = renewed.refreshToken
        return renewed.accessToken
      }

      // Proactively refresh a session token if its JWT expires within 60 seconds.
      if (!diagnosing && auth.kind === 'session' && auth.token && auth.refreshToken && auth.clientId) {
        const exp = jwtExpiresAtMs(auth.token)
        const nowMs = (options.now ?? Date.now)()
        if (exp !== null && exp - nowMs <= 60_000) {
          await persistRefreshedSession()
        }
      }

      const client = new PostieHttpClient({
        apiUrl: auth.apiUrl,
        token: auth.token,
        timeoutMs: requestTimeout,
        fetchImpl: options.fetchImpl,
        preview: parsed.booleans.has('dry-run'),
        maxGetRetries: diagnosing ? 0 : undefined,
        sleep: options.sleep,
        userAgent: `postie-cli/${cliVersion()}`,
        refreshToken: auth.kind === 'session' && auth.refreshToken && auth.clientId ? persistRefreshedSession : undefined,
      })

      return { auth, client }
    }
    if (cmd === 'doctor') return await doctor(io, mode, cliVersion(), configPath, setup)
    const { auth, client } = await setup()

    const discoverWorkspace = async (product: 'mail' | 'dispatch' = 'mail'): Promise<string> => {
      if (auth.workspaceId) return auth.workspaceId
      const me = await client.requestJson<{ workspaceId?: string | null; workspace?: { id?: string } | null }>({
        method: 'GET',
        path: '/v1/me',
      })
      const id = me.data?.workspaceId ?? me.data?.workspace?.id
      if (id) return id
      const workspaces = await client.requestJson<Array<{ id: string; name?: string; access?: { mail?: boolean; dispatch?: boolean } }>>({
        method: 'GET',
        path: '/v1/workspaces',
      })
      const list = Array.isArray(workspaces.data) ? workspaces.data.filter((w) => w.access?.[product] !== false) : []
      if (list.length === 1) return list[0].id
      if (list.length > 1) {
        const choices = list.map((w) => `${w.id}${w.name ? ` (${w.name})` : ''}`).join(', ')
        throw invalidInput(`Multiple workspaces available (${choices}). Pass --workspace <id> or save one with "postie auth use <profile> --workspace <id>".`)
      }
      throw invalidInput('No workspace ID configured. Pass --workspace <id> or set POSTIE_WORKSPACE_ID.')
    }

    let workspace: Promise<string> | undefined
    const resolveWorkspaceId = () => workspace ??= discoverWorkspace(cmd === 'dispatch' ? 'dispatch' : 'mail')
    const wsPath = async (suffix: string) => `/v1/workspaces/${encodeURIComponent(await resolveWorkspaceId())}${suffix}`
    const flag = (name: string) => flagOne(parsed, name)
    const has = (name: string) => parsed.booleans.has(name)
    const onInterrupt = options.onInterrupt ?? ((handler: () => void) => {
      process.once('SIGINT', handler)
      return () => { process.removeListener('SIGINT', handler) }
    })
    const list = listReader({
      client, io, mode, flag, has, onInterrupt,
      auth, resume: resumePage, defaultLimit: operation.options.find(o => o.name === 'limit')?.default,
    })
    const mailbox = flag('mailbox')
    if (mailbox?.includes('@')) {
      const path = await wsPath('/mail/mailboxes')
      type Mailbox = { id: string; address: string | null; addresses: string[] }
      const result = await client.requestJson<Mailbox[]>({ method: 'GET', path }).catch(error => {
        if (error instanceof CliError && error.code === 'forbidden')
          error.message += ' Address lookup needs mail:read. Pass a mailbox ID instead.'
        throw error
      })
      if (result.nextCursor != null) throw invalidInput('Incomplete mailbox list. Use a mailbox ID.')
      const address = mailbox.trim().toLowerCase()
      const matches = result.data.filter(box =>
        [box.address, ...(box.addresses ?? [])].some(value => value?.toLowerCase() === address))
      if (matches.length !== 1) throw invalidInput(matches.length
        ? 'Multiple readable mailboxes match. Choose an ID from ' + matches.map(box => box.id).join(', ')
        : 'No readable mailbox matches. Check "postie mail mailboxes list" or use a mailbox ID.')
      parsed.flags.set('mailbox', [matches[0].id])
    }

    if (cmd === 'dispatch') {
      const code = await runDispatchCommand({
        client, list, wsPath, resolveWorkspaceId,
        io,
        mode,
        agent,
        args: parsed.positionals.slice(1),
        flag,
        flags: (name) => flagAll(parsed, name),
        has,
        fetchImpl: options.fetchImpl ?? fetch,
        openBrowser: options.openBrowser ?? tryOpenBrowser,
        sleep: options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms))),
        now: options.now ?? Date.now,
        onInterrupt,
      })
      if (code !== null) return code
    }

    if (cmd === 'auth' && sub === 'status') {
      const me = await client.requestJson({ method: 'GET', path: '/v1/me' })
      writeSuccess(io, mode, {
        data: {
          source: auth.source,
          envVar: auth.envVarName,
          kind: auth.kind,
          profile: auth.profileName,
          apiUrl: auth.apiUrl,
          caller: me.data,
        },
        requestId: me.requestId,
      })
      return EXIT_CODES.ok
    }

    if (cmd === 'schema') {
      const doc = await client.requestJson({ method: 'GET', path: '/v1/openapi.json', auth: false })
      writeSuccess(io, mode, { data: doc.data, requestId: doc.requestId })
      return EXIT_CODES.ok
    }

    // --- Discovery ---
    if (cmd === 'health') {
      const res = await client.requestJson({ method: 'GET', path: '/v1/health', auth: false })
      writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
      return EXIT_CODES.ok
    }

    if (cmd === 'me') {
      const res = await client.requestJson({ method: 'GET', path: '/v1/me' })
      writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
      return EXIT_CODES.ok
    }

    if (cmd === 'workspaces' && sub === 'list') {
      await list('/v1/workspaces')
      return EXIT_CODES.ok
    }

    if (cmd === 'capabilities') {
      const res = await client.requestJson({ method: 'GET', path: await wsPath('/mail/capabilities') })
      writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
      return EXIT_CODES.ok
    }

    // --- Mail ---
    if (cmd === 'mail') {
      const mailArgs = parsed.positionals.slice(1)
      const [mCmd, mSub, mSub2] = mailArgs

      // --- Mailboxes & reads ---
      if (mCmd === 'mailboxes' && mSub === 'list') {
        await list(await wsPath('/mail/mailboxes'))
        return EXIT_CODES.ok
      }

      if (mCmd === 'labels' && mSub === 'list') {
        const mailboxId = requireFlag(parsed, 'mailbox')
        const res = await client.requestJson({
          method: 'GET',
          path: await wsPath(`/mail/mailboxes/${encodeURIComponent(mailboxId)}/labels`),
        })
        writeSuccess(io, mode, { data: res.data, nextCursor: res.nextCursor, requestId: res.requestId })
        return EXIT_CODES.ok
      }

      if (mCmd === 'signatures' && mSub === 'list') {
        const mailboxId = requireFlag(parsed, 'mailbox')
        const res = await client.requestJson<Array<{ id: string; name: string; preview: string; isDefaultNew: boolean; isDefaultReply: boolean }>>({
          method: 'GET',
          path: await wsPath(`/mail/mailboxes/${encodeURIComponent(mailboxId)}/signatures`),
        })
        writeSuccess(io, mode, {
          data: res.data,
          nextCursor: res.nextCursor,
          requestId: res.requestId,
          human: () => {
            const list = Array.isArray(res.data) ? res.data : []
            if (!list.length) return 'No signatures configured on this mailbox.'
            return list.map((sig) => {
              const tags = [sig.isDefaultNew ? 'default:new' : '', sig.isDefaultReply ? 'default:reply' : ''].filter(Boolean)
              const tagStr = tags.length ? ` [${tags.join(', ')}]` : ''
              const previewStr = sig.preview ? ` — ${sig.preview}` : ''
              return `${sig.id}  ${sig.name}${tagStr}${previewStr}`
            }).join('\n')
          },
        })
        return EXIT_CODES.ok
      }

      if (mCmd === 'recipients' && mSub === 'list') {
        const res = await client.requestJson({
          method: 'GET',
          path: await wsPath('/mail/recipients'),
          query: { q: flagOne(parsed, 'q'), limit: flagInt(parsed, 'limit') },
        })
        writeSuccess(io, mode, { data: res.data, nextCursor: res.nextCursor, requestId: res.requestId })
        return EXIT_CODES.ok
      }

      if (mCmd === 'outbox') {
        if (mSub === 'list') {
          const res = await client.requestJson({
            method: 'GET',
            path: await wsPath('/mail/outbox'),
            query: { mailboxId: flagOne(parsed, 'mailbox'), limit: flagInt(parsed, 'limit') },
          })
          writeSuccess(io, mode, { data: res.data, nextCursor: res.nextCursor, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'get') {
          const outboxId = requirePositional(mailArgs, 2, 'outboxId')
          const res = await client.requestJson({
            method: 'GET',
            path: await wsPath(`/mail/outbox/${encodeURIComponent(outboxId)}`),
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'retry') {
          const outboxId = requirePositional(mailArgs, 2, 'outboxId')
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath(`/mail/outbox/${encodeURIComponent(outboxId)}/retry`),
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
      }

      if (mCmd === 'messages') {
        if (mSub === 'list') {
          const mailboxId = requireFlag(parsed, 'mailbox')
          await list(await wsPath(`/mail/mailboxes/${encodeURIComponent(mailboxId)}/messages`), {
            folder: flag('folder'), labelId: flag('label-id'), labelScope: flag('label-scope'), threadId: flag('thread-id'), q: flag('q'),
          })
          return EXIT_CODES.ok
        }
        if (mSub === 'get') {
          const messageId = requirePositional(mailArgs, 2, 'messageId')
          const res = await client.requestJson({
            method: 'GET',
            path: await wsPath(`/mail/messages/${encodeURIComponent(messageId)}`),
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'batch-get') {
          const messageIds = mailArgs.slice(2)
          if (!messageIds.length) throw invalidInput('Give at least one message ID.')
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath('/mail/messages/batch'),
            body: { messageIds },
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'reply-context') {
          const messageId = requirePositional(mailArgs, 2, 'messageId')
          const res = await client.requestJson({
            method: 'GET',
            path: await wsPath(`/mail/messages/${encodeURIComponent(messageId)}/reply-context`),
            query: { mode: flagOne(parsed, 'mode') },
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'attachment' && mSub2 === 'download') {
          const messageId = requirePositional(mailArgs, 3, 'messageId')
          const attachmentId = requirePositional(mailArgs, 4, 'attachmentId')
          const outPath = requireFlag(parsed, 'out')
          const res = await client.requestBinary({
            path: await wsPath(`/mail/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`),
            query: { disposition: flagOne(parsed, 'disposition') },
          })
          writeFileSync(outPath, res.bytes)
          writeSuccess(io, mode, {
            data: { path: outPath, bytes: res.bytes.byteLength, contentType: res.contentType },
            requestId: res.requestId,
            human: () => `Saved ${res.bytes.byteLength} bytes to ${outPath}`,
          })
          return EXIT_CODES.ok
        }
        if (mSub === 'delete-forever') {
          const messageId = requirePositional(mailArgs, 2, 'messageId')
          if (!parsed.booleans.has('confirm') || !parsed.booleans.has('yes')) {
            throw invalidInput('Permanent deletion is irreversible. Pass both --confirm and --yes to proceed.', 'confirmation_required')
          }
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath(`/mail/messages/${encodeURIComponent(messageId)}/delete-forever`),
            body: { confirm: true },
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
      }

      // --- Actions, including snooze ---
      if (mCmd === 'actions') {
        if (mSub === 'run') {
          const action = requireFlag(parsed, 'action')
          const targets = buildTargets(parsed)
          const labelId = flagOne(parsed, 'label-id')
          const sourceLabelId = flagOne(parsed, 'source-label-id')
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath('/mail/actions'),
            body: {
              action,
              targets,
              ...(labelId ? { labelId } : {}),
              ...(sourceLabelId ? { sourceLabelId } : {}),
            },
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'undo') {
          const token = requirePositional(mailArgs, 2, 'undoToken')
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath('/mail/actions/undo'),
            body: { token },
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'mark-all-read') {
          const mailboxId = requireFlag(parsed, 'mailbox')
          const folder = flagOne(parsed, 'folder')
          const labelId = flagOne(parsed, 'label-id')
          const q = flagOne(parsed, 'q')
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath('/mail/actions/mark-all-read'),
            body: {
              mailboxId,
              ...(folder ? { folder } : {}),
              ...(labelId ? { labelId } : {}),
              ...(q ? { q } : {}),
            },
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'snooze') {
          const targets = buildTargets(parsed)
          const snoozeUntil = parseEpochMs(requireFlag(parsed, 'until'), 'until')
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath('/mail/snooze'),
            body: { targets, snoozeUntil },
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'unsnooze') {
          const targets = buildTargets(parsed)
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath('/mail/unsnooze'),
            body: { targets },
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
      }

      // --- Drafts & compose ---
      if (mCmd === 'drafts') {
        if (mSub === 'list') {
          const res = await client.requestJson({
            method: 'GET',
            path: await wsPath('/mail/drafts'),
            query: { mailboxId: flagOne(parsed, 'mailbox') },
          })
          writeSuccess(io, mode, { data: res.data, nextCursor: res.nextCursor, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'get') {
          const draftId = requirePositional(mailArgs, 2, 'draftId')
          const res = await client.requestJson({
            method: 'GET',
            path: await wsPath(`/mail/drafts/${encodeURIComponent(draftId)}`),
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'save') {
          const mailboxId = requireFlag(parsed, 'mailbox')
          const id = flagOne(parsed, 'id')
          const revision = flagInt(parsed, 'revision')
          const signatureId = flagOne(parsed, 'signature-id') ?? flagOne(parsed, 'signature')
          const { bodyText, bodyHtml } = await resolveMessageBody(parsed, io)
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath('/mail/drafts'),
            body: {
              ...(id ? { id } : {}),
              ...(revision !== undefined ? { revision } : {}),
              mailboxId,
              fromAddress: flagOne(parsed, 'from') ?? '',
              to: flagOne(parsed, 'to') ?? '',
              cc: flagOne(parsed, 'cc') ?? '',
              bcc: flagOne(parsed, 'bcc') ?? '',
              subject: flagOne(parsed, 'subject') ?? '',
              bodyText,
              bodyHtml: bodyHtml ?? '',
              ...(flagOne(parsed, 'reply-to') ? { replyToMessageId: flagOne(parsed, 'reply-to') } : {}),
              ...(flagOne(parsed, 'forward-of') ? { forwardOfMessageId: flagOne(parsed, 'forward-of') } : {}),
              ...(flagOne(parsed, 'forward-source-mailbox') ? { forwardSourceMailboxId: flagOne(parsed, 'forward-source-mailbox') } : {}),
              quoteIncludeAttachments: parsed.booleans.has('quote-include-attachments'),
              signatureId: signatureId ?? null,
            },
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'discard') {
          const draftId = requirePositional(mailArgs, 2, 'draftId')
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath(`/mail/drafts/${encodeURIComponent(draftId)}/discard`),
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'attachments') {
          if (mSub2 === 'add') {
            const draftId = requirePositional(mailArgs, 3, 'draftId')
            const filePath = requireFlag(parsed, 'file')
            const bytes = readFileSync(filePath)
            const filename = flagOne(parsed, 'filename') ?? basename(filePath)
            const mimeType = flagOne(parsed, 'mime-type') ?? guessMimeType(filePath)
            const imageSize = flagOne(parsed, 'image-size') ?? null
            const res = await client.requestJson({
              method: 'POST',
              path: await wsPath(`/mail/drafts/${encodeURIComponent(draftId)}/attachments`),
              body: {
                filename,
                mimeType,
                imageSize,
                dataBase64: bytes.toString('base64'),
              },
            })
            writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
            return EXIT_CODES.ok
          }
          if (mSub2 === 'get') {
            const draftId = requirePositional(mailArgs, 3, 'draftId')
            const attachmentId = requirePositional(mailArgs, 4, 'attachmentId')
            const outPath = requireFlag(parsed, 'out')
            const res = await client.requestBinary({
              path: await wsPath(`/mail/drafts/${encodeURIComponent(draftId)}/attachments/${encodeURIComponent(attachmentId)}`),
            })
            writeFileSync(outPath, res.bytes)
            writeSuccess(io, mode, {
              data: { path: outPath, bytes: res.bytes.byteLength, contentType: res.contentType },
              requestId: res.requestId,
              human: () => `Saved ${res.bytes.byteLength} bytes to ${outPath}`,
            })
            return EXIT_CODES.ok
          }
          if (mSub2 === 'remove') {
            const draftId = requirePositional(mailArgs, 3, 'draftId')
            const attachmentId = requirePositional(mailArgs, 4, 'attachmentId')
            const res = await client.requestJson({
              method: 'POST',
              path: await wsPath(`/mail/drafts/${encodeURIComponent(draftId)}/attachments/${encodeURIComponent(attachmentId)}/remove`),
            })
            writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
            return EXIT_CODES.ok
          }
        }
      }

      if (mCmd === 'compose' && mSub === 'preview') {
        const mailboxId = requireFlag(parsed, 'mailbox')
        const fromAddress = requireFlag(parsed, 'from')
        const res = await client.requestJson({
          method: 'POST',
          path: await wsPath('/mail/compose/preview'),
          body: {
            mailboxId,
            fromAddress,
            to: flagOne(parsed, 'to') ?? '',
            cc: flagOne(parsed, 'cc') ?? '',
            bcc: flagOne(parsed, 'bcc') ?? '',
          },
        })
        writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
        return EXIT_CODES.ok
      }

      // --- Sending ---
      if (mCmd === 'send') {
        if (!has('dry-run') && !has('yes')) {
          throw invalidInput(
            agent
              ? 'Refusing to send mail without --yes in agent mode.'
              : 'Sending mail requires --yes to confirm.',
            'confirmation_required',
          )
        }
        const operationId = flagOne(parsed, 'operation-id') ?? randomUUID()
        const mailboxId = requireFlag(parsed, 'mailbox')
        const fromAddress = requireFlag(parsed, 'from')
        let draftId = flagOne(parsed, 'draft-id')
        let draftVersion = flagInt(parsed, 'draft-version')
        const signatureId = flagOne(parsed, 'signature-id') ?? flagOne(parsed, 'signature')
        const attachPaths = flagAll(parsed, 'attach')
        if (attachPaths.length > 0 && draftId) {
          throw invalidInput('Cannot combine --attach with --draft-id. Attach files to the draft with "postie mail drafts attachments add" first.')
        }
        const to = flagOne(parsed, 'to') ?? ''
        const cc = flagOne(parsed, 'cc') ?? ''
        const bcc = flagOne(parsed, 'bcc') ?? ''
        const subject = flagOne(parsed, 'subject') ?? ''
        const replyToMessageId = flagOne(parsed, 'reply-to')
        const forwardOfMessageId = flagOne(parsed, 'forward-of')
        const forwardSourceMailboxId = flagOne(parsed, 'forward-source-mailbox')
        const quoteIncludeAttachments = parsed.booleans.has('quote-include-attachments')

        if (!validRecipientLists(to, cc, bcc))
          throw new Blocked('Provide 1–10 valid recipients across To, Cc and Bcc.')
        if (has('dry-run')) {
          return await previewSend(
            client,
            io,
            mode,
            await resolveWorkspaceId(),
            { mailboxId, fromAddress, to, cc, bcc },
            subject,
            attachPaths,
            [...flagAll(parsed, 'body-file'), ...flagAll(parsed, 'body-html-file')],
            has('immediate'),
            Boolean(draftId),
          )
        }
        const { bodyText, bodyHtml } = await resolveMessageBody(parsed, io)
        if (attachPaths.length > 0) {
          // Read all attachment files upfront before creating a draft.
          const files = attachPaths.map((filePath) => ({
            filename: basename(filePath),
            mimeType: guessMimeType(filePath),
            dataBase64: readFileSync(filePath).toString('base64'),
          }))
          const savedDraft = await client.requestJson<{ id: string; revision: number }>({
            method: 'POST',
            path: await wsPath('/mail/drafts'),
            body: {
              mailboxId,
              fromAddress,
              to,
              cc,
              bcc,
              subject,
              bodyText,
              bodyHtml: bodyHtml ?? '',
              ...(replyToMessageId ? { replyToMessageId } : {}),
              ...(forwardOfMessageId ? { forwardOfMessageId } : {}),
              ...(forwardSourceMailboxId ? { forwardSourceMailboxId } : {}),
              quoteIncludeAttachments,
              signatureId: signatureId ?? null,
            },
          })
          draftId = savedDraft.data.id
          draftVersion = savedDraft.data.revision
          try {
            for (const file of files) {
              await client.requestJson({
                method: 'POST',
                path: await wsPath(`/mail/drafts/${encodeURIComponent(draftId)}/attachments`),
                body: { ...file, imageSize: null },
              })
            }
          } catch (uploadErr) {
            // Clean up the temporary draft if an attachment fails to upload.
            await client.requestJson({
              method: 'POST',
              path: await wsPath(`/mail/drafts/${encodeURIComponent(draftId)}/discard`),
            }).catch(() => {})
            throw uploadErr
          }
        }

        const workspaceId = await resolveWorkspaceId()
        const path = `/v1/workspaces/${encodeURIComponent(workspaceId)}/mail/sends`
        if (mode === 'human') io.stderr(clean(`Sending with operationId: ${operationId}\n`))
        const res = await client.requestJson({
          method: 'POST',
          path,
          body: {
            operationId,
            mailboxId,
            fromAddress,
            to,
            cc,
            bcc,
            subject,
            body: bodyText,
            ...(bodyHtml !== undefined ? { bodyHtml } : {}),
            ...(draftId ? { draftId } : {}),
            ...(draftVersion !== undefined ? { draftVersion } : {}),
            ...(replyToMessageId ? { replyToMessageId } : {}),
            ...(forwardOfMessageId ? { forwardOfMessageId } : {}),
            ...(forwardSourceMailboxId ? { forwardSourceMailboxId } : {}),
            ...(quoteIncludeAttachments ? { quoteIncludeAttachments: true } : {}),
            ...(signatureId !== undefined ? { signatureId } : {}),
            ...(parsed.booleans.has('immediate') ? { immediate: true } : {}),
          },
        }).then(result => {
          const status = result.data as { operationId?: string, status?: string } | null
          if (status?.operationId !== operationId || !status.status) throw new Error('Missing send receipt')
          return result
        }).catch((cause: unknown) => {
          const error = cause instanceof CliError ? cause : undefined
          if (error && (error.code === 'unauthenticated' || (error.status && error.status >= 400 && error.status < 500 && error.status !== 408))) throw error
          const context = ['--workspace=' + quote(workspaceId)]
          if (auth.profileName) context.push('--profile=' + quote(auth.profileName))
          else if (explicitApiUrl) context.push('--api-url=' + quote(auth.apiUrl))
          const lookup = ['postie mail sends get', ...context, '--', quote(operationId)].join(' ')
          throw new CliError({
            operationId, code: error?.code ?? 'unavailable', requestId: error?.requestId,
            exitCode: error?.exitCode ?? EXIT_CODES.unavailable, retryable: false,
            message: `Delivery status unknown. Check with "${lookup}". Do not resend until confirmed.`,
          })
        })
        writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
        return EXIT_CODES.ok
      }

      if (mCmd === 'sends') {
        if (mSub === 'get') {
          const operationId = requirePositional(mailArgs, 2, 'operationId')
          const res = await client.requestJson({
            method: 'GET',
            path: await wsPath(`/mail/sends/${encodeURIComponent(operationId)}`),
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
        if (mSub === 'cancel') {
          const operationId = requirePositional(mailArgs, 2, 'operationId')
          const res = await client.requestJson({
            method: 'POST',
            path: await wsPath(`/mail/sends/${encodeURIComponent(operationId)}/cancel`),
          })
          writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
          return EXIT_CODES.ok
        }
      }
    }

    throw invalidInput(`Unknown command: "${parsed.positionals.join(' ')}". Run "postie --help" to list commands.`)
  } catch (err) {
    const cliErr =
      err instanceof CliError
        ? err
        : new CliError({
            code: 'unexpected_error',
            message: err instanceof Error ? err.message : String(err),
            exitCode: EXIT_CODES.unexpected,
            retryable: false,
          })
    if (parsed.booleans.has('dry-run')) return previewFailure(io, mode, cliErr)
    writeError(stream ? { ...io, stdout: io.stderr } : io, mode, cliErr, found?.topic, operation && shortUsage(operation))
    return cliErr.exitCode
  }
}
