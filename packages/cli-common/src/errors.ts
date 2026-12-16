export const EXIT_CODES = {
  ok: 0,
  unexpected: 1,
  invalidInput: 2,
  unauthenticated: 3,
  forbidden: 4,
  notFound: 5,
  conflict: 6,
  rateLimited: 7,
  unavailable: 8,
} as const

export type ExitCode = (typeof EXIT_CODES)[keyof typeof EXIT_CODES]

export interface CliErrorOptions {
  code: string
  message: string
  exitCode: ExitCode
  retryable?: boolean
  requestId?: string
  docsUrl?: string
  status?: number
  operationId?: string
}

export class CliError extends Error {
  readonly code: string
  readonly exitCode: ExitCode
  readonly retryable: boolean
  readonly requestId?: string
  readonly docsUrl?: string
  readonly status?: number
  readonly operationId?: string

  constructor(options: CliErrorOptions) {
    super(options.message)
    this.name = 'CliError'
    this.code = options.code
    this.exitCode = options.exitCode
    this.retryable = options.retryable ?? false
    this.requestId = options.requestId
    this.docsUrl = options.docsUrl
    this.status = options.status
    this.operationId = options.operationId
  }
}

export function exitCodeForApiError(code: string, status?: number): ExitCode {
  switch (code) {
    case 'invalid_request':
    case 'method_not_allowed':
      return EXIT_CODES.invalidInput
    case 'unauthenticated':
      return EXIT_CODES.unauthenticated
    case 'forbidden':
      return EXIT_CODES.forbidden
    case 'not_found':
      return EXIT_CODES.notFound
    case 'conflict':
      return EXIT_CODES.conflict
    case 'rate_limited':
      return EXIT_CODES.rateLimited
    case 'maintenance':
    case 'unavailable':
      return EXIT_CODES.unavailable
    default:
      if (status === 400 || status === 405 || status === 422) return EXIT_CODES.invalidInput
      if (status === 401) return EXIT_CODES.unauthenticated
      if (status === 403) return EXIT_CODES.forbidden
      if (status === 404) return EXIT_CODES.notFound
      if (status === 409) return EXIT_CODES.conflict
      if (status === 429) return EXIT_CODES.rateLimited
      if (status !== undefined && status >= 500) return EXIT_CODES.unavailable
      return EXIT_CODES.unexpected
  }
}

export function isRetryableApiError(code: string, status?: number): boolean {
  return (
    code === 'rate_limited' ||
    code === 'maintenance' ||
    code === 'unavailable' ||
    status === 429 ||
    status === 502 ||
    status === 503 ||
    status === 504
  )
}

export function invalidInput(message: string, code = 'invalid_request'): CliError {
  return new CliError({
    code,
    message,
    exitCode: EXIT_CODES.invalidInput,
    retryable: false,
  })
}
