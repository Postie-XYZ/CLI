import { previewFailure } from './preview.ts'
import { doctor } from './doctor.ts'
import { listReader, prepareList } from './lists.ts'
import { API_OPERATIONS, type ApiOperationId } from '@postie-internal/client/contract'
import { define, type CommandSpec, shortUsage, validate, suggestion } from './definition.ts'
import { completion, candidates } from './completion.ts'
import { quote } from '@postie-internal/cli-common/terminal'
import { formatHelp, formatTree } from './help.ts'
import { tryOpenBrowser } from '@postie-internal/cli-common/browser'
import { CliError, EXIT_CODES, invalidInput } from '@postie-internal/cli-common/errors'
import { DISPATCH_COMMANDS, DISPATCH_MULTI_OPERATION_COMMANDS, runDispatchCommand } from './dispatch.ts'
import { MAIL_COMMANDS, MAIL_MULTI_OPERATION_COMMANDS, runMailCommand } from './mail.ts'
import { flagAll, flagInt, flagOne, requireFlag, type ParsedArgs } from './args.ts'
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
  type ProfileStore,
  type StoredProfile,
} from '@postie-internal/client/profiles'
import {
  cliSignInUrlForApiUrl,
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

/** /v1 operations with no command of their own. */
export const OPERATIONS_WITHOUT_COMMAND = [
  // `auth logout` signs out.
  'signOut',
  // For apps that keep their own copy of a contact book or calendar.
  'getContactBatch', 'getContactCards', 'getContactBook', 'listContactChanges',
  'listCalendarChanges', 'getCalendarFiles', 'saveCalendarFile', 'deleteCalendarFile',
  // Contacts and calendars are read-only in this CLI.
  'createContact', 'updateContact', 'deleteContact',
  'createCalendarEvent', 'updateCalendarEvent', 'deleteCalendarEvent',
] as const satisfies readonly ApiOperationId[]

/**
 * Single source of truth mapping every other /v1 API operation to its CLI command.
 * Tested by `tests/cli-contract.test.ts` so the CLI and API contract cannot drift.
 */
export const OPERATION_COMMANDS: Record<Exclude<ApiOperationId, (typeof OPERATIONS_WITHOUT_COMMAND)[number]>, CommandSpec> = {
  // `doctor` checks the server first, and `auth status` shows the caller.
  getHealth: define({ command: 'doctor', operationId: 'getHealth', summary: 'Check configuration, sign-in, workspace and product access without printing private data.' }),
  getMe: define({ command: 'auth status', operationId: 'getMe', summary: 'Show the active sign-in and who the server sees as the caller.' }),
  listWorkspaces: define({ command: 'workspaces list', operationId: 'listWorkspaces', summary: 'List workspaces this credential can use.', optional: ['limit', 'cursor'] }),
  ...MAIL_COMMANDS,
  ...DISPATCH_COMMANDS,
}

export const LOCAL_COMMANDS: readonly CommandSpec[] = [
  define({ command: 'doctor', summary: 'Check configuration, sign-in, workspace and product access without printing private data.' }),
  define({ command: 'auth login', summary: 'Sign in interactively with WorkOS device login (browser + MFA). Never replaces another account without asking.', optional: ['client-id', 'no-browser', 'replace'] }),
  define({ command: 'auth import', summary: 'Save an API key from stdin into a local profile (0600).', required: ['token-stdin', 'profile'], optional: ['replace'] }),
  define({ command: 'auth status', summary: 'Show the active sign-in and who the server sees as the caller.' }),
  define({ command: 'auth list', summary: 'List saved local profiles (never prints tokens); --check tries each one.', optional: ['check'] }),
  define({ command: 'auth use', summary: 'Switch the active local profile (and optionally set its default workspace).', args: ['profile'] }),
  define({ command: 'auth rename', summary: 'Rename a saved profile. The active profile stays active.', args: ['profile', 'newProfile'] }),
  define({ command: 'auth logout', summary: 'Sign out a session profile (/v1/auth/sign-out) and remove the saved profile.' }),
  define({ command: 'completion', summary: 'Generate a shell completion script.', args: ['shell'] }),
  define({ command: 'schema', summary: 'Show machine-readable /v1 operations and CLI command map.', optional: ['remote'] }),
]

/** Commands that serve more than one API operation, such as uploads and sending with --dry-run. */
export const MULTI_OPERATION_COMMANDS: ReadonlySet<string> = new Set([...MAIL_MULTI_OPERATION_COMMANDS, ...DISPATCH_MULTI_OPERATION_COMMANDS])

// List each command once, even when it serves several operations.
export const ALL_COMMANDS: readonly CommandSpec[] = [...LOCAL_COMMANDS, ...Object.values(OPERATION_COMMANDS)].filter(
  (spec, index, all) => all.findIndex((other) => other.command === spec.command) === index,
)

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

type ProfileRow = ReturnType<typeof profileRows>[number]

function profileRows(store: ProfileStore) {
  return Object.entries(store.profiles).map(([name, item]) => ({
    name,
    kind: item.kind ?? 'api_key',
    apiUrl: item.apiUrl,
    workspaceId: item.workspaceId ?? null,
    user: item.user?.email ?? null,
    active: store.activeProfile === name,
    updatedAt: item.updatedAt,
  }))
}

function profileLine(p: ProfileRow): string {
  return `${p.active ? '*' : ' '} ${p.name}  [${p.kind}]  ${p.apiUrl}${p.user ? `  ${p.user}` : ''}${p.workspaceId ? `  workspace=${p.workspaceId}` : ''}`
}

/** "conor@example.com on https://…", for messages about a saved profile. Never includes a token. */
function describeProfile(profile: StoredProfile): string {
  const who = profile.user?.email ?? (profile.kind === 'session' ? 'a sign-in' : 'an API key')
  return `${who} on ${profile.apiUrl}`
}

/** Same person on the same server, so signing in again should refresh this profile rather than add one. */
function sameAccount(saved: StoredProfile, apiUrl: string, user: { id: string } | undefined): boolean {
  return saved.kind === 'session' && saved.apiUrl === apiUrl && Boolean(user && saved.user && saved.user.id === user.id)
}

/** A name from the email domain: conor@gopostie.xyz → "gopostie", made unique. */
function suggestProfileName(email: string | undefined, store: ProfileStore): string {
  const label = (email?.split('@')[1]?.split('.')[0] ?? '').toLowerCase().replace(/[^a-z0-9._-]/g, '').slice(0, 60) || 'profile'
  let name = label
  for (let n = 2; store.profiles[name]; n++) name = `${label}-${n}`
  return name
}

async function askProfileName(input: {
  ask: (question: string) => Promise<string | null>
  io: CliIo
  store: ProfileStore
  who: string
  suggestion: string
}): Promise<string | null> {
  const { ask, io, store, who, suggestion } = input
  const hasOthers = Object.keys(store.profiles).length > 0
  io.stderr(
    hasOthers
      ? `You already have another profile on this machine, so choose a name for ${who}.\n`
      : `Choose a name for ${who}.\n`,
  )
  for (let attempt = 0; attempt < 5; attempt++) {
    const answer = await ask(`Name for this profile [${suggestion}]: `)
    if (answer === null) return null
    let name: string
    try {
      name = validateProfileName(answer.trim() || suggestion)
    } catch (error) {
      io.stderr(`${(error as Error).message}\n`)
      continue
    }
    if (store.profiles[name]) {
      io.stderr(`"${name}" already holds ${describeProfile(store.profiles[name])}. Choose another name.\n`)
      continue
    }
    return name
  }
  return null
}

function activeNote(profileName: string, active: boolean, previousActive: string | null): string {
  if (!active) {
    return `Active profile is still "${previousActive}". Add --profile ${profileName} to a command to use it once, or run "postie auth use ${profileName}" to switch.`
  }
  return previousActive && previousActive !== profileName ? `"${profileName}" is now the active profile (was "${previousActive}").` : ''
}

/** Best-effort server sign-out for a session token. Returns whether the server confirmed it. */
async function signOutSession(
  profile: { apiUrl: string; token: string },
  timeoutMs: number | undefined,
  options: RunCliOptions,
): Promise<boolean> {
  try {
    const client = new PostieHttpClient({
      apiUrl: profile.apiUrl,
      token: profile.token,
      timeoutMs,
      fetchImpl: options.fetchImpl,
      sleep: options.sleep,
      userAgent: `postie-cli/${cliVersion()}`,
    })
    await client.requestJson({ method: 'POST', path: '/v1/auth/sign-out' })
    return true
  } catch {
    return false
  }
}

/** Tries one saved profile against its own server. Never prints the token. */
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
    const tree = wantsHelp && parsed.booleans.has('all')
    if (found && (isGroup || (wantsHelp && operation))) {
      writeSuccess(io, mode, {
        data: { name: 'postie-cli', version: cliVersion(), topic: found.topic, commands: found.commands },
        human: () => tree && !operation ? formatTree(found.topic, found.commands) : formatHelp(found.topic, found.commands, cliVersion()),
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
        human: () => tree ? formatTree('', ALL_COMMANDS) : formatHelp('', ALL_COMMANDS, cliVersion()),
      })
      return EXIT_CODES.ok
    }

    if (!operation) throw unknownCommand(parsed.positionals)
    if (operation.command === 'auth use' && parsed.positionals.length === 2) {
      // Name the saved profiles so the next try works; "auth list" shows the details.
      const names = Object.keys(loadProfiles(configPath).profiles)
      throw invalidInput(
        names.length
          ? `Missing required argument <profile>. Saved profiles: ${names.join(', ')}. Run "postie auth use <profile>".`
          : 'Missing required argument <profile>. No profiles are saved yet. Run "postie auth login" first.',
      )
    }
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
        const explicitProfile = flagOne(parsed, 'profile')
        if (explicitProfile !== undefined) validateProfileName(explicitProfile)
        const workspaceId = flagOne(parsed, 'workspace') ?? env.POSTIE_WORKSPACE_ID

        const device = await requestDeviceAuthorization({
          clientId,
          workosOrigin: options.workosOrigin,
          timeoutMs,
          fetchImpl: options.fetchImpl,
        })
        const verifyUrl =
          cliSignInUrlForApiUrl(apiUrl, device.user_code) ??
          device.verification_uri_complete ??
          device.verification_uri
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
        const user = tokens.user ? { id: tokens.user.id, email: tokens.user.email, ...(displayName ? { displayName } : {}) } : undefined
        const who = user?.email ?? 'this account'
        // A prompt needs a person at the terminal; JSON output means a script is reading.
        const ask = mode === 'human' ? io.prompt : undefined
        const discardNewSession = () => signOutSession({ apiUrl, token: tokens.accessToken }, timeoutMs, options)
        const store = loadProfiles(configPath)

        let profileName: string
        let replaced: StoredProfile | undefined
        if (explicitProfile !== undefined) {
          profileName = validateProfileName(explicitProfile)
          const existing = store.profiles[profileName]
          if (existing && !sameAccount(existing, apiUrl, user)) {
            const confirmed =
              parsed.booleans.has('replace') ||
              (ask && /^y(es)?$/i.test(((await ask(`Profile "${profileName}" holds ${describeProfile(existing)}. Replace it with ${who}? [y/N] `)) ?? '').trim()))
            if (!confirmed) {
              await discardNewSession()
              throw invalidInput(
                `Profile "${profileName}" already holds ${describeProfile(existing)}. Nothing was saved. ` +
                  `Sign in again with another --profile name, or add --replace to overwrite it.`,
              )
            }
            replaced = existing
          }
        } else {
          const match = Object.entries(store.profiles).find(([, saved]) => sameAccount(saved, apiUrl, user))
          if (match) {
            profileName = match[0]
          } else {
            const suggestion = suggestProfileName(user?.email, store)
            const hasOthers = Object.keys(store.profiles).length > 0
            if (ask) {
              const chosen = await askProfileName({ ask, io, store, who, suggestion })
              if (!chosen) {
                await discardNewSession()
                throw invalidInput('Sign-in cancelled. Nothing was saved.')
              }
              profileName = chosen
            } else if (!hasOthers) {
              profileName = suggestion
            } else {
              await discardNewSession()
              throw invalidInput(
                `${who} is not saved in any profile yet. Nothing was saved. ` +
                  `Sign in again with --profile <name> to keep it alongside your other profiles.`,
              )
            }
          }
        }

        if (replaced?.kind === 'session' && replaced.token) {
          await signOutSession(replaced, timeoutMs, options)
        }
        const previousActive = store.activeProfile && store.profiles[store.activeProfile] ? store.activeProfile : null
        store.profiles[profileName] = {
          kind: 'session',
          token: tokens.accessToken,
          ...(tokens.refreshToken ? { refreshToken: tokens.refreshToken } : {}),
          clientId,
          apiUrl,
          ...(workspaceId ? { workspaceId } : {}),
          ...(user ? { user } : {}),
          updatedAt: new Date().toISOString(),
        }
        // --profile only picks where to save; it never changes the active profile, unless none is active yet.
        const active = explicitProfile === undefined || !previousActive || previousActive === profileName
        if (active) store.activeProfile = profileName
        saveProfiles(store, configPath)

        writeSuccess(io, mode, {
          data: {
            kind: 'session',
            profile: profileName,
            apiUrl,
            workspaceId: workspaceId ?? null,
            user: user ?? null,
            active,
            activeProfile: store.activeProfile,
            replaced: replaced ? { kind: replaced.kind ?? 'api_key', apiUrl: replaced.apiUrl, user: replaced.user?.email ?? null } : null,
            configPath,
          },
          human: () =>
            [
              ...(replaced ? [`Replaced ${describeProfile(replaced)} in profile "${profileName}".`] : []),
              `Signed in${user ? ` as ${user.email}` : ''} and saved profile "${profileName}" (${apiUrl}).`,
              activeNote(profileName, active, previousActive),
            ].filter(Boolean).join('\n'),
        })
        return EXIT_CODES.ok
      }

      if (sub === 'import') {
        if (!parsed.booleans.has('token-stdin')) {
          throw invalidInput('Pass --token-stdin and pipe the API key on stdin so tokens never appear in shell history.')
        }
        const profileName = validateProfileName(requireFlag(parsed, 'profile'))
        const existingProfile = loadProfiles(configPath).profiles[profileName]
        if (existingProfile && !parsed.booleans.has('replace')) {
          throw invalidInput(
            `Profile "${profileName}" already holds ${describeProfile(existingProfile)}. Nothing was saved. ` +
              `Choose another --profile name, or add --replace to overwrite it.`,
          )
        }
        const rawToken = io.readStdin ? (await io.readStdin()).trim() : ''
        if (!rawToken) throw invalidInput('No token received on stdin.')
        const apiUrl = normalizeApiUrl(explicitApiUrl ?? env.POSTIE_API_URL ?? DEFAULT_API_URL)
        const workspaceId = flagOne(parsed, 'workspace') ?? env.POSTIE_WORKSPACE_ID
        const store = loadProfiles(configPath)
        const replaced = store.profiles[profileName]
        if (replaced?.kind === 'session' && replaced.token) {
          await signOutSession(replaced, timeoutMs, options)
        }
        const previousActive = store.activeProfile && store.profiles[store.activeProfile] ? store.activeProfile : null
        store.profiles[profileName] = {
          kind: 'api_key',
          token: rawToken,
          apiUrl,
          ...(workspaceId ? { workspaceId } : {}),
          updatedAt: new Date().toISOString(),
        }
        const active = !previousActive || previousActive === profileName
        if (active) store.activeProfile = profileName
        saveProfiles(store, configPath)
        writeSuccess(io, mode, {
          data: { kind: 'api_key', profile: profileName, apiUrl, workspaceId: workspaceId ?? null, active, activeProfile: store.activeProfile, configPath },
          human: () => [`Saved API key profile "${profileName}" (${apiUrl}).`, activeNote(profileName, active, previousActive)].filter(Boolean).join('\n'),
        })
        return EXIT_CODES.ok
      }

      if (sub === 'list') {
        const store = loadProfiles(configPath)
        const profiles = profileRows(store)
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
            profiles.length ? profiles.map((p) => profileLine(p) + checkText(p.name)).join('\n') : 'No saved profiles.',
        })
        return EXIT_CODES.ok
      }

      if (sub === 'use') {
        const name = validateProfileName(sub2!)
        const store = loadProfiles(configPath)
        if (!store.profiles[name]) throw invalidInput(`Profile "${name}" does not exist. Run "postie auth list" to see saved profiles.`)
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

      if (sub === 'rename') {
        const from = validateProfileName(sub2!)
        const to = validateProfileName(rest[0]!)
        const store = loadProfiles(configPath)
        if (!store.profiles[from]) throw invalidInput(`Profile "${from}" does not exist. Run "postie auth list" to see saved profiles.`)
        if (store.profiles[to]) throw invalidInput(`Profile "${to}" already exists. Choose another name.`)
        // Keep the saved order so "auth list" does not shuffle.
        store.profiles = Object.fromEntries(Object.entries(store.profiles).map(([key, value]) => [key === from ? to : key, value]))
        if (store.activeProfile === from) store.activeProfile = to
        saveProfiles(store, configPath)
        writeSuccess(io, mode, {
          data: { renamed: from, profile: to, activeProfile: store.activeProfile },
          human: () => `Renamed profile "${from}" to "${to}".`,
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
        // Best-effort remote sign-out; local credentials are always removed.
        const sessionSignedOut = existing.kind === 'session' && Boolean(existing.token) && (await signOutSession(existing, timeoutMs, options))
        delete store.profiles[name]
        const wasActive = store.activeProfile === name
        if (wasActive) {
          store.activeProfile = Object.keys(store.profiles)[0] ?? null
        }
        saveProfiles(store, configPath)
        writeSuccess(io, mode, {
          data: { removed: name, kind: existing.kind ?? 'api_key', sessionSignedOut, activeProfile: store.activeProfile },
          human: () =>
            [
              existing.kind === 'session'
                ? `Signed out and removed session profile "${name}".`
                : `Removed API key profile "${name}". (Revoke the key in Postie ID or Admin to invalidate it.)`,
              wasActive && store.activeProfile ? `Active profile is now "${store.activeProfile}".` : '',
            ].filter(Boolean).join('\n'),
        })
        return EXIT_CODES.ok
      }

      throw invalidInput(`Unknown auth subcommand: ${sub ?? '(none)'}. Use login, import, status, list, use, rename, or logout.`)
    }

    if (cmd === 'schema' && !parsed.booleans.has('remote')) {
      const operations = API_OPERATIONS.map(op => ({
        operationId: op.operationId,
        method: op.method,
        path: op.path,
        permission: op.permission,
        summary: op.summary,
        cliCommand: (OPERATION_COMMANDS as Partial<Record<ApiOperationId, CommandSpec>>)[op.operationId]?.command ?? null,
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
        if (error instanceof CliError && error.code === 'forbidden' && operation.conditionalPermissions?.mailboxAddress)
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
    if (cmd === 'workspaces' && sub === 'list') {
      await list('/v1/workspaces')
      return EXIT_CODES.ok
    }

    if (cmd === 'mail') {
      const code = await runMailCommand({ client, io, mode, list, wsPath, resolveWorkspaceId, parsed, agent, auth, explicitApiUrl, now: options.now ?? Date.now })
      if (code !== null) return code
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
