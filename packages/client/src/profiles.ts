import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { CliError, EXIT_CODES, invalidInput } from '@postie-internal/cli-common/errors'

export const DEFAULT_API_URL = 'https://api.gopostie.xyz'

export interface StoredProfile {
  kind?: 'api_key' | 'session'
  token: string
  refreshToken?: string
  clientId?: string
  apiUrl: string
  workspaceId?: string
  user?: {
    id: string
    email: string
    displayName?: string
  }
  updatedAt: string
}

export interface ProfileStore {
  version: 1
  activeProfile: string | null
  profiles: Record<string, StoredProfile>
}

export interface ResolvedAuth {
  kind: 'api_key' | 'session' | 'none'
  token: string | null
  refreshToken: string | null
  clientId: string | null
  apiUrl: string
  workspaceId: string | null
  source: 'env' | 'profile' | 'none'
  envVarName: 'POSTIE_API_TOKEN' | 'POSTIE_TOKEN' | null
  profileName: string | null
}

const PROFILE_NAME_RE = /^[a-zA-Z0-9._-]{1,64}$/

export function validateProfileName(name: string): string {
  const trimmed = name.trim()
  if (!PROFILE_NAME_RE.test(trimmed)) {
    throw invalidInput('Profile name must be 1–64 characters using letters, numbers, ".", "_" or "-".')
  }
  return trimmed
}

export function normalizeApiUrl(raw: string): string {
  let parsed: URL
  try {
    parsed = new URL(raw.trim())
  } catch {
    throw invalidInput(`Invalid API URL: ${raw}`)
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw invalidInput(`API URL must use https:// or http:// (got ${parsed.protocol})`)
  }
  if (parsed.protocol === 'http:' && parsed.hostname !== '127.0.0.1' && parsed.hostname !== 'localhost' && parsed.hostname !== 'api.localhost') {
    throw invalidInput('Plain http:// is only allowed for api.localhost, localhost or 127.0.0.1; use https:// for remote hosts.')
  }
  return parsed.origin + parsed.pathname.replace(/\/+$/, '')
}

export function defaultProfilesPath(env: Record<string, string | undefined> = process.env): string {
  if (env.POSTIE_CONFIG_PATH) return env.POSTIE_CONFIG_PATH
  const base = env.XDG_CONFIG_HOME || join(homedir(), '.config')
  return join(base, 'postie', 'profiles.json')
}

export function emptyStore(): ProfileStore {
  return { version: 1, activeProfile: null, profiles: {} }
}

export function loadProfiles(configPath: string): ProfileStore {
  if (!existsSync(configPath)) return emptyStore()
  let parsed: unknown
  try {
    parsed = JSON.parse(readFileSync(configPath, 'utf8'))
  } catch {
    throw new CliError({
      code: 'invalid_config',
      message: `Profile store at ${configPath} is not valid JSON.`,
      exitCode: EXIT_CODES.unexpected,
    })
  }
  if (!parsed || typeof parsed !== 'object') return emptyStore()
  const record = parsed as Partial<ProfileStore>
  return {
    version: 1,
    activeProfile: typeof record.activeProfile === 'string' ? record.activeProfile : null,
    profiles: record.profiles && typeof record.profiles === 'object' ? { ...record.profiles } : {},
  }
}

export function saveProfiles(store: ProfileStore, configPath: string): void {
  const dir = dirname(configPath)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  try {
    chmodSync(dir, 0o700)
  } catch {
    // Best-effort on filesystems that ignore POSIX modes.
  }
  const tmpPath = `${configPath}.${process.pid}.${Date.now()}.tmp`
  writeFileSync(tmpPath, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 })
  chmodSync(tmpPath, 0o600)
  renameSync(tmpPath, configPath)
  chmodSync(configPath, 0o600)
}

/**
 * A saved profile always talks to the server it signed in to. An --api-url or
 * POSTIE_API_URL naming another server is refused, so the profile's token is
 * never sent anywhere else.
 */
function profileApiUrl(
  profileName: string,
  profileUrl: string | undefined,
  overrideFlag: string | undefined,
  overrideEnv: string | undefined,
): string {
  const own = normalizeApiUrl(profileUrl ?? DEFAULT_API_URL)
  const [source, raw] = overrideFlag !== undefined ? ['--api-url', overrideFlag] : ['POSTIE_API_URL', overrideEnv]
  if (raw === undefined || raw.trim() === '') return own
  const asked = normalizeApiUrl(raw)
  if (asked !== own) {
    throw invalidInput(
      `Profile "${profileName}" is signed in to ${own}, but ${source} asks for ${asked}. ` +
        `Postie won't send this profile's sign-in to another server. ` +
        `Use a profile for that server (see "postie auth list") or sign in to it: postie auth login --api-url ${asked} --profile <name>.`,
    )
  }
  return own
}

export function resolveAuth(options: {
  profile?: string
  apiUrl?: string
  workspace?: string
  env?: Record<string, string | undefined>
  configPath?: string
}): ResolvedAuth {
  const env = options.env ?? process.env
  const configPath = options.configPath ?? defaultProfilesPath(env)
  const store = loadProfiles(configPath)

  if (options.profile) {
    const name = validateProfileName(options.profile)
    const found = store.profiles[name]
    if (!found) {
      throw invalidInput(`Profile "${name}" does not exist. Run "postie auth list" to see saved profiles.`)
    }
    return {
      kind: found.kind ?? 'api_key',
      token: found.token,
      refreshToken: found.refreshToken ?? null,
      clientId: found.clientId ?? null,
      apiUrl: profileApiUrl(name, found.apiUrl, options.apiUrl, env.POSTIE_API_URL),
      workspaceId: options.workspace ?? env.POSTIE_WORKSPACE_ID ?? found.workspaceId ?? null,
      source: 'profile',
      envVarName: null,
      profileName: name,
    }
  }

  const envApiToken = env.POSTIE_API_TOKEN?.trim()
  const envToken = envApiToken || env.POSTIE_TOKEN?.trim()
  if (envToken) {
    return {
      kind: 'api_key',
      token: envToken,
      refreshToken: null,
      clientId: null,
      apiUrl: normalizeApiUrl(options.apiUrl ?? env.POSTIE_API_URL ?? DEFAULT_API_URL),
      workspaceId: options.workspace ?? env.POSTIE_WORKSPACE_ID ?? null,
      source: 'env',
      envVarName: envApiToken ? 'POSTIE_API_TOKEN' : 'POSTIE_TOKEN',
      profileName: null,
    }
  }

  if (store.activeProfile && store.profiles[store.activeProfile]) {
    const active = store.profiles[store.activeProfile]
    return {
      kind: active.kind ?? 'api_key',
      token: active.token,
      refreshToken: active.refreshToken ?? null,
      clientId: active.clientId ?? null,
      apiUrl: profileApiUrl(store.activeProfile, active.apiUrl, options.apiUrl, env.POSTIE_API_URL),
      workspaceId: options.workspace ?? env.POSTIE_WORKSPACE_ID ?? active.workspaceId ?? null,
      source: 'profile',
      envVarName: null,
      profileName: store.activeProfile,
    }
  }

  return {
    kind: 'none',
    token: null,
    refreshToken: null,
    clientId: null,
    apiUrl: normalizeApiUrl(options.apiUrl ?? env.POSTIE_API_URL ?? DEFAULT_API_URL),
    workspaceId: options.workspace ?? env.POSTIE_WORKSPACE_ID ?? null,
    source: 'none',
    envVarName: null,
    profileName: null,
  }
}
