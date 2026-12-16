import { parseApiError } from './validation.ts'
import { CliError, EXIT_CODES, exitCodeForApiError, isRetryableApiError } from '@postie-internal/cli-common/errors'

export interface HttpClientOptions {
  preview?: boolean
  apiUrl: string
  token: string | null
  timeoutMs?: number
  maxGetRetries?: number
  fetchImpl?: typeof fetch
  sleep?: (ms: number) => Promise<void>
  userAgent?: string
  /** Optional hook to refresh an expired session token (e.g. WorkOS refresh_token). */
  refreshToken?: () => Promise<string | null>
}

export interface ApiJsonResult<T = unknown> {
  data: T
  nextCursor?: string | null
  requestId?: string
  status: number
}

export interface ApiBinaryResult {
  bytes: Uint8Array
  contentType: string
  contentDisposition: string | null
  requestId?: string
  status: number
}

const DEFAULT_TIMEOUT_MS = 15_000
const DEFAULT_MAX_GET_RETRIES = 2
const MAX_RETRY_AFTER_MS = 5_000

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))

function parseRetryAfterMs(header: string | null, attempt: number): number {
  if (header) {
    const seconds = Number(header)
    if (Number.isFinite(seconds) && seconds >= 0) {
      return Math.min(Math.round(seconds * 1000), MAX_RETRY_AFTER_MS)
    }
    const timestamp = Date.parse(header)
    if (Number.isFinite(timestamp)) {
      return Math.min(Math.max(0, timestamp - Date.now()), MAX_RETRY_AFTER_MS)
    }
  }
  return Math.min(250 * 2 ** attempt, MAX_RETRY_AFTER_MS)
}

function buildUrl(apiUrl: string, path: string, query?: Record<string, string | number | undefined>): string {
  const normalizedPath = path.startsWith('/') ? path : `/${path}`
  const url = new URL(`${apiUrl}${normalizedPath}`)
  if (query) {
    for (const [key, value] of Object.entries(query)) {
      if (value !== undefined && value !== '') url.searchParams.set(key, String(value))
    }
  }
  return url.toString()
}

export class PostieHttpClient {
  private readonly preview: boolean
  readonly apiUrl: string
  private token: string | null
  private readonly timeoutMs: number
  private readonly maxGetRetries: number
  private readonly fetchImpl: typeof fetch
  private readonly sleep: (ms: number) => Promise<void>
  private readonly userAgent: string
  private readonly refreshToken?: () => Promise<string | null>

  constructor(options: HttpClientOptions) {
    this.preview = options.preview ?? false
    this.apiUrl = options.apiUrl.replace(/\/+$/, '')
    this.token = options.token
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.maxGetRetries = options.maxGetRetries ?? DEFAULT_MAX_GET_RETRIES
    this.fetchImpl = options.fetchImpl ?? fetch
    this.sleep = options.sleep ?? defaultSleep
    this.userAgent = options.userAgent ?? 'postie-cli/1.0.0'
    this.refreshToken = options.refreshToken
  }

  async requestJson<T = unknown>(options: {
    method: 'GET' | 'POST'
    path: string
    query?: Record<string, string | number | undefined>
    body?: unknown
    auth?: boolean
    signal?: AbortSignal
  }): Promise<ApiJsonResult<T>> {
    const response = await this.send(options)
    const requestId = response.headers.get('x-request-id') ?? undefined
    const text = await response.text()
    let parsed: unknown
    try {
      parsed = text ? JSON.parse(text) : {}
    } catch {
      throw new CliError({
        code: 'unavailable',
        message: `Server returned non-JSON response (HTTP ${response.status}).`,
        exitCode: EXIT_CODES.unavailable,
        retryable: response.status >= 500,
        requestId,
        status: response.status,
      })
    }

    if (!response.ok) {
      throw this.toApiError(parsed, response.status, requestId)
    }

    const record = parsed as Record<string, unknown>
    const resolvedRequestId = typeof record.requestId === 'string' ? record.requestId : requestId
    if ('data' in record) {
      return {
        data: record.data as T,
        ...(record.nextCursor !== undefined ? { nextCursor: record.nextCursor as string | null } : {}),
        requestId: resolvedRequestId,
        status: response.status,
      }
    }
    return {
      data: parsed as T,
      requestId: resolvedRequestId,
      status: response.status,
    }
  }

  async requestBinary(options: {
    path: string
    query?: Record<string, string | number | undefined>
  }): Promise<ApiBinaryResult> {
    const response = await this.send({ method: 'GET', path: options.path, query: options.query, auth: true })
    const requestId = response.headers.get('x-request-id') ?? undefined
    if (!response.ok) {
      let parsed: unknown = {}
      try {
        parsed = JSON.parse(await response.text())
      } catch {
        // Fall through to status-based error.
      }
      throw this.toApiError(parsed, response.status, requestId)
    }

    const bytes = new Uint8Array(await response.arrayBuffer())
    return {
      bytes,
      contentType: response.headers.get('content-type') ?? 'application/octet-stream',
      contentDisposition: response.headers.get('content-disposition'),
      requestId,
      status: response.status,
    }
  }

  private async send(options: {
    method: 'GET' | 'POST'
    path: string
    query?: Record<string, string | number | undefined>
    body?: unknown
    auth?: boolean
    signal?: AbortSignal
  }): Promise<Response> {
    if (this.preview) {
      // Only reviewed reads. Some legacy GETs provision personal spaces or log activity.
      const path = new URL(buildUrl(this.apiUrl, options.path)).pathname
      const read =
        options.method === 'GET' &&
        /^\/v1\/(?:me|workspaces(?:\/[^/]+\/(?:mail\/(?:mailboxes|capabilities)|dispatch\/(?:resolve|items\/[^/]+\/share-links)))?)$/.test(
          path,
        )
      const page =
        options.method === 'GET' &&
        /^\/v1\/workspaces\/[^/]+\/dispatch\/items$/.test(path) &&
        options.query?.limit === 1
      const compose = options.method === 'POST' && /^\/v1\/workspaces\/[^/]+\/mail\/compose\/preview$/.test(path)
      if (!read && !page && !compose)
        throw new CliError({
          code: 'unsafe_preview',
          message: 'Request blocked during dry run.',
          exitCode: EXIT_CODES.invalidInput,
        })
    }
    const requireAuth = options.auth ?? true
    if (requireAuth && !this.token) {
      throw new CliError({
        code: 'unauthenticated',
        message: 'No credential configured. Set POSTIE_API_TOKEN, run "postie auth login", or run "postie auth import --token-stdin --profile <name>".',
        exitCode: EXIT_CODES.unauthenticated,
        retryable: false,
      })
    }

    const url = buildUrl(this.apiUrl, options.path, options.query)
    let bodyText: string | undefined
    if (options.body !== undefined) {
      bodyText = JSON.stringify(options.body)
    }

    const attempts = options.method === 'GET' ? this.maxGetRetries + 1 : 1
    let refreshed = false
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      options.signal?.throwIfAborted()
      const headers: Record<string, string> = {
        Accept: 'application/json',
        'User-Agent': this.userAgent,
      }
      if (requireAuth && this.token) {
        headers.Authorization = `Bearer ${this.token}`
      }
      if (bodyText !== undefined) {
        headers['Content-Type'] = 'application/json'
      }

      let response: Response
      try {
        response = await this.fetchImpl(url, {
          method: options.method,
          headers,
          body: bodyText,
          redirect: 'error',
          signal: options.signal ? AbortSignal.any([options.signal, AbortSignal.timeout(this.timeoutMs)]) : AbortSignal.timeout(this.timeoutMs),
        })
      } catch (cause) {
        options.signal?.throwIfAborted()
        const message = cause instanceof Error ? cause.message : String(cause)
        const isRedirect = /redirect/i.test(message)
        if (isRedirect) {
          throw new CliError({
            code: 'redirect_refused',
            message: 'Refused HTTP redirect so the API credential is never forwarded to another host.',
            exitCode: EXIT_CODES.unavailable,
            retryable: false,
          })
        }
        const isTimeout =
          (cause instanceof Error && (cause.name === 'TimeoutError' || cause.name === 'AbortError')) ||
          /timeout|aborted/i.test(message)
        if (options.method === 'GET' && attempt + 1 < attempts) {
          await this.sleep(parseRetryAfterMs(null, attempt))
          continue
        }
        throw new CliError({
          code: 'unavailable',
          message: isTimeout ? `Request timed out after ${this.timeoutMs}ms.` : `Network error reaching ${this.apiUrl}: ${message}`,
          exitCode: EXIT_CODES.unavailable,
          retryable: true,
        })
      }

      if (requireAuth && response.status === 401 && !refreshed && this.refreshToken) {
        refreshed = true
        const nextToken = await this.refreshToken()
        if (nextToken) {
          this.token = nextToken
          attempt -= 1
          continue
        }
      }

      if (options.method === 'GET' && (response.status === 429 || response.status === 503) && attempt + 1 < attempts) {
        await this.sleep(parseRetryAfterMs(response.headers.get('retry-after'), attempt))
        continue
      }

      return response
    }

    throw new CliError({
      code: 'unavailable',
      message: 'Request failed after retries.',
      exitCode: EXIT_CODES.unavailable,
      retryable: true,
    })
  }

  private toApiError(parsed: unknown, status: number, fallbackRequestId?: string): CliError {
    const validated = parseApiError(parsed)
    if (validated) {
      const { error, requestId } = validated
      return new CliError({
        code: error.code,
        message: error.message,
        exitCode: exitCodeForApiError(error.code, status),
        retryable: isRetryableApiError(error.code, status),
        requestId: requestId || fallbackRequestId,
        docsUrl: error.docsUrl,
        status,
      })
    }
    const code = status === 401 ? 'unauthenticated' : status === 403 ? 'forbidden' : status === 404 ? 'not_found' : status === 409 ? 'conflict' : status === 429 ? 'rate_limited' : status >= 500 ? 'unavailable' : 'invalid_request'
    return new CliError({
      code,
      message: `API request failed with HTTP ${status}.`,
      exitCode: exitCodeForApiError(code, status),
      retryable: isRetryableApiError(code, status),
      requestId: fallbackRequestId,
      status,
    })
  }
}
