import { createInterface } from 'node:readline'
import { clean, terminalResult } from './terminal.ts'
import type { CliError } from './errors.ts'

export type OutputMode = 'json' | 'human'

export interface CliIo {
  stdout: (text: string) => void
  stderr: (text: string) => void
  isTTY: boolean
  columns?: number
  command?: string
  nextPage?: (cursor: string, resume?: boolean) => string
  readStdin?: () => Promise<string>
  /** Raw bytes to stdout, for `--out -` downloads. */
  writeBytes?: (bytes: Uint8Array) => Promise<void>
  /**
   * Ask a question and read one line. Present only when a person can answer
   * (stdin and stderr are terminals). Resolves null on Ctrl+C or Ctrl+D.
   */
  prompt?: (question: string) => Promise<string | null>
}

function terminalPrompt(question: string): Promise<string | null> {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stderr })
    let answered = false
    rl.on('SIGINT', () => rl.close())
    rl.on('close', () => {
      if (!answered) {
        process.stderr.write('\n')
        resolve(null)
      }
    })
    rl.question(question, (answer) => {
      answered = true
      rl.close()
      resolve(answer)
    })
  })
}

export function defaultIo(): CliIo {
  return {
    stdout: (text) => process.stdout.write(text),
    stderr: (text) => process.stderr.write(text),
    columns: process.stdout.columns,
    isTTY: Boolean(process.stdout.isTTY),
    readStdin: async () => {
      const chunks: Buffer[] = []
      for await (const chunk of process.stdin) {
        chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk)
      }
      return Buffer.concat(chunks).toString('utf8')
    },
    writeBytes: (bytes) => new Promise<void>((resolve, reject) => {
      process.stdout.write(bytes, (error) => (error ? reject(error) : resolve()))
    }),
    ...(process.stdin.isTTY && process.stderr.isTTY ? { prompt: terminalPrompt } : {}),
  }
}

export function resolveOutputMode(options: { json?: boolean; env?: Record<string, string | undefined>; isTTY: boolean }): OutputMode {
  if (options.json) return 'json'
  if (options.env?.POSTIE_MODE === 'agent') return 'json'
  if (!options.isTTY) return 'json'
  return 'human'
}

export function isAgentMode(options: { json?: boolean; env?: Record<string, string | undefined>; isTTY: boolean }): boolean {
  return options.env?.POSTIE_MODE === 'agent' || Boolean(options.json) || !options.isTTY
}

export interface SuccessEnvelope {
  schemaVersion: '1'
  ok: true
  data: unknown
  page?: { nextCursor: string | null } | { resume: string }
  requestId?: string
}

export interface ErrorEnvelope {
  schemaVersion: '1'
  ok: false
  error: {
    code: string
    message: string
    retryable: boolean
    operationId?: string
    outcome?: 'unknown'
  }
  requestId?: string
}

export function writeSuccess(
  io: CliIo,
  mode: OutputMode,
  payload: {
    data: unknown
    resume?: string
    nextCursor?: string | null
    requestId?: string
    human?: () => string
  },
): void {
  if (mode === 'json') {
    const envelope: SuccessEnvelope = {
      schemaVersion: '1',
      ok: true,
      data: payload.data,
      ...(payload.resume ? { page: { resume: payload.resume } } : payload.nextCursor !== undefined ? { page: { nextCursor: payload.nextCursor } } : {}),
      ...(payload.requestId ? { requestId: payload.requestId } : {}),
    }
    io.stdout(`${JSON.stringify(envelope, null, 2)}\n`)
    return
  }

  const rendered = payload.human ? payload.human() : io.command === 'schema'
    ? JSON.stringify(payload.data, null, 2)
    : terminalResult(io.command ?? '', payload.data, io.columns ?? 100)
  const continuation = payload.resume ?? payload.nextCursor
  const next = continuation && io.nextPage ? '\n\nNext page: ' + io.nextPage(continuation, Boolean(payload.resume)) : ''
  const text = clean(rendered + next)
  io.stdout(text.endsWith('\n') ? text : `${text}\n`)
}

/**
 * What to do next, in plain words, for people reading the error (#508). Scripts
 * use `code` in the JSON envelope instead. Null when the message already says it.
 */
export function errorHint(error: CliError, helpFor?: string): string | null {
  const said = (text: string) => error.message.includes(text)
  switch (error.code) {
    case 'unauthenticated':
      return said('auth login') ? null : 'Sign in again with "postie auth login", or check the API key.'
    case 'forbidden':
      return 'Your sign-in or API key is not allowed to do this here.'
    case 'not_found':
      return said('postie ') ? null : 'Check the ID or name.'
    case 'rate_limited':
      return 'Too many requests. Wait a minute, then try again.'
    case 'invalid_request':
    case 'invalid_input':
      return helpFor && !said('--help') ? `See "postie ${helpFor} --help".` : null
    default:
      return error.retryable ? 'Try again in a moment.' : null
  }
}

export function writeError(io: CliIo, mode: OutputMode, error: CliError, helpFor?: string, usage?: string): void {
  if (mode === 'json') {
    const envelope: ErrorEnvelope = {
      schemaVersion: '1',
      ok: false,
      error: {
        code: error.code,
        message: error.message,
        retryable: error.retryable,
        ...(error.operationId ? { operationId: error.operationId, outcome: 'unknown' as const } : {}),
      },
      ...(error.requestId ? { requestId: error.requestId } : {}),
    }
    io.stdout(`${JSON.stringify(envelope, null, 2)}\n`)
    return
  }

  const hint = errorHint(error, helpFor)
  const syntax = usage && error.code === 'invalid_request' ? `Usage: ${usage}\n` : ''
  const reference = error.requestId ? `Reference: ${error.requestId}\n` : ''
  io.stderr(clean(`Error: ${error.message}\n${syntax}${hint ? `${hint}\n` : ''}${reference}`))
}
