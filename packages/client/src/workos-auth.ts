import { CliError, EXIT_CODES } from '@postie-internal/cli-common/errors'

export const WORKOS_API_ORIGIN = 'https://api.workos.com'

export const DEFAULT_CLIENT_IDS = {
  production: 'client_01M94MYAXKMGPJGRTZQQGZ0V01',
} as const

export function defaultClientIdForApiUrl(apiUrl: string): string | null {
  try {
    const host = new URL(apiUrl).hostname.toLowerCase()
    if (host === 'api.gopostie.xyz') return DEFAULT_CLIENT_IDS.production
  } catch {
    // Fall through.
  }
  return null
}

/**
 * Maps an `api.<host>` server URL to Postie's account-chooser sign-in URL for CLI pairing.
 * Returns null for non-`api.` custom hosts so callers fall back to WorkOS's verification URL.
 */
export function cliSignInUrlForApiUrl(apiUrl: string, userCode: string): string | null {
  try {
    const parsed = new URL(apiUrl)
    const host = parsed.hostname.toLowerCase()
    if (!host.startsWith('api.') || host.length <= 4) return null
    const mailUrl = new URL(parsed.origin)
    mailUrl.hostname = `mail.${host.slice(4)}`
    mailUrl.pathname = '/cli/sign-in'
    mailUrl.search = new URLSearchParams({ code: userCode }).toString()
    return mailUrl.toString()
  } catch {
    return null
  }
}

export interface DeviceAuthorization {
  device_code: string
  user_code: string
  verification_uri: string
  verification_uri_complete?: string
  expires_in: number
  interval?: number
}

export interface WorkosAuthTokens {
  accessToken: string
  refreshToken: string | null
  user?: {
    id: string
    email: string
    firstName?: string | null
    lastName?: string | null
  }
  organizationId?: string | null
}

const DEFAULT_TIMEOUT_MS = 15_000
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

/** Returns the JWT `exp` claim (epoch ms) without verifying signature, or null. */
export function jwtExpiresAtMs(token: string): number | null {
  const parts = token.split('.')
  if (parts.length !== 3) return null
  try {
    const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8')) as { exp?: unknown }
    return typeof payload.exp === 'number' && Number.isFinite(payload.exp) ? payload.exp * 1000 : null
  } catch {
    return null
  }
}

export async function requestDeviceAuthorization(options: {
  clientId: string
  workosOrigin?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}): Promise<DeviceAuthorization> {
  const origin = (options.workosOrigin ?? WORKOS_API_ORIGIN).replace(/\/+$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  const body = new URLSearchParams({ client_id: options.clientId })

  let response: Response
  try {
    response = await fetchImpl(`${origin}/user_management/authorize/device`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    })
  } catch (cause) {
    throw new CliError({
      code: 'unavailable',
      message: `Could not start WorkOS device login: ${cause instanceof Error ? cause.message : String(cause)}`,
      exitCode: EXIT_CODES.unavailable,
      retryable: true,
    })
  }

  const parsed = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok || typeof parsed.device_code !== 'string' || typeof parsed.user_code !== 'string' || typeof parsed.verification_uri !== 'string') {
    const message =
      typeof parsed.error_description === 'string'
        ? parsed.error_description
        : typeof parsed.message === 'string'
          ? parsed.message
          : `WorkOS device authorization failed (HTTP ${response.status}).`
    throw new CliError({
      code: 'unauthenticated',
      message,
      exitCode: EXIT_CODES.unauthenticated,
      retryable: false,
    })
  }

  return {
    device_code: parsed.device_code,
    user_code: parsed.user_code,
    verification_uri: parsed.verification_uri,
    verification_uri_complete: typeof parsed.verification_uri_complete === 'string' ? parsed.verification_uri_complete : undefined,
    expires_in: typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 300,
    interval: typeof parsed.interval === 'number' && parsed.interval > 0 ? parsed.interval : 5,
  }
}

function parseTokenPayload(parsed: Record<string, unknown>): WorkosAuthTokens {
  if (typeof parsed.access_token !== 'string' || !parsed.access_token) {
    throw new CliError({
      code: 'unauthenticated',
      message: 'WorkOS did not return an access token.',
      exitCode: EXIT_CODES.unauthenticated,
      retryable: false,
    })
  }
  const rawUser = parsed.user && typeof parsed.user === 'object' ? (parsed.user as Record<string, unknown>) : null
  return {
    accessToken: parsed.access_token,
    refreshToken: typeof parsed.refresh_token === 'string' && parsed.refresh_token ? parsed.refresh_token : null,
    user: rawUser && typeof rawUser.id === 'string' && typeof rawUser.email === 'string'
      ? {
          id: rawUser.id,
          email: rawUser.email,
          firstName: typeof rawUser.first_name === 'string' ? rawUser.first_name : null,
          lastName: typeof rawUser.last_name === 'string' ? rawUser.last_name : null,
        }
      : undefined,
    organizationId: typeof parsed.organization_id === 'string' ? parsed.organization_id : null,
  }
}

export async function pollDeviceToken(options: {
  clientId: string
  deviceCode: string
  expiresInSeconds: number
  intervalSeconds?: number
  workosOrigin?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  now?: () => number
}): Promise<WorkosAuthTokens> {
  const origin = (options.workosOrigin ?? WORKOS_API_ORIGIN).replace(/\/+$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  const sleep = options.sleep ?? defaultSleep
  const now = options.now ?? Date.now
  const deadline = now() + options.expiresInSeconds * 1000
  let intervalMs = Math.max(1, options.intervalSeconds ?? 5) * 1000

  while (now() < deadline) {
    await sleep(intervalMs)
    const body = new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      client_id: options.clientId,
      device_code: options.deviceCode,
    })

    let response: Response
    try {
      response = await fetchImpl(`${origin}/user_management/authenticate`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded',
          Accept: 'application/json',
        },
        body: body.toString(),
        redirect: 'error',
        signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
      })
    } catch (cause) {
      throw new CliError({
        code: 'unavailable',
        message: `Network error while waiting for sign-in: ${cause instanceof Error ? cause.message : String(cause)}`,
        exitCode: EXIT_CODES.unavailable,
        retryable: true,
      })
    }

    const parsed = (await response.json().catch(() => ({}))) as Record<string, unknown>
    if (response.ok) {
      return parseTokenPayload(parsed)
    }

    const errCode = typeof parsed.error === 'string' ? parsed.error : ''
    if (errCode === 'authorization_pending') {
      continue
    }
    if (errCode === 'slow_down') {
      intervalMs += 5_000
      continue
    }
    if (errCode === 'access_denied') {
      throw new CliError({
        code: 'forbidden',
        message: 'Sign-in was declined in the browser.',
        exitCode: EXIT_CODES.forbidden,
        retryable: false,
      })
    }
    if (errCode === 'expired_token') {
      throw new CliError({
        code: 'unauthenticated',
        message: 'The device login code expired before sign-in finished. Run "postie auth login" again.',
        exitCode: EXIT_CODES.unauthenticated,
        retryable: false,
      })
    }

    const message =
      typeof parsed.error_description === 'string'
        ? parsed.error_description
        : typeof parsed.message === 'string'
          ? parsed.message
          : `WorkOS sign-in failed (HTTP ${response.status}).`
    throw new CliError({
      code: 'unauthenticated',
      message,
      exitCode: EXIT_CODES.unauthenticated,
      retryable: false,
    })
  }

  throw new CliError({
    code: 'unauthenticated',
    message: 'The device login code expired before sign-in finished. Run "postie auth login" again.',
    exitCode: EXIT_CODES.unauthenticated,
    retryable: false,
  })
}

export async function refreshSessionToken(options: {
  clientId: string
  refreshToken: string
  workosOrigin?: string
  timeoutMs?: number
  fetchImpl?: typeof fetch
}): Promise<WorkosAuthTokens> {
  const origin = (options.workosOrigin ?? WORKOS_API_ORIGIN).replace(/\/+$/, '')
  const fetchImpl = options.fetchImpl ?? fetch
  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: options.clientId,
    refresh_token: options.refreshToken,
  })

  let response: Response
  try {
    response = await fetchImpl(`${origin}/user_management/authenticate`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        Accept: 'application/json',
      },
      body: body.toString(),
      redirect: 'error',
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_TIMEOUT_MS),
    })
  } catch (cause) {
    throw new CliError({
      code: 'unavailable',
      message: `Could not refresh sign-in session: ${cause instanceof Error ? cause.message : String(cause)}`,
      exitCode: EXIT_CODES.unavailable,
      retryable: true,
    })
  }

  const parsed = (await response.json().catch(() => ({}))) as Record<string, unknown>
  if (!response.ok) {
    // Keep WorkOS's reason (#508): "expired" alone hid why a session ended.
    const reason = (typeof parsed.error_description === 'string' && parsed.error_description
      ? parsed.error_description
      : typeof parsed.error === 'string' && parsed.error ? parsed.error : `HTTP ${response.status}`
    ).replace(/\.+$/, '')
    throw new CliError({
      code: 'unauthenticated',
      message: `Your sign-in has ended and could not be renewed (WorkOS: ${reason}). Run "postie auth login" to sign in again.`,
      exitCode: EXIT_CODES.unauthenticated,
      retryable: false,
    })
  }

  return parseTokenPayload(parsed)
}
