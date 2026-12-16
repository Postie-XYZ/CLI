import { existsSync, statSync } from 'node:fs'
import { CliError, EXIT_CODES, type ExitCode } from '@postie-internal/cli-common/errors'
import type { PostieHttpClient } from '@postie-internal/client/http'
import type { CliIo, OutputMode } from '@postie-internal/cli-common/output'
import type { ResolvedAuth } from '@postie-internal/client/profiles'

const steps = {
  version: 'postie --version',
  configuration: 'postie auth list',
  health: 'postie auth status',
  authentication: 'postie auth status',
  workspace: 'postie workspaces list',
  mail: 'postie mail capabilities',
  dispatch: 'postie dispatch list --limit 1 --fields id',
}
type Step = keyof typeof steps
type Check = { name: Step; status: 'pass' | 'warn' | 'fail' | 'skip'; reason: string; next: string }
type Caller = { kind: string; permissions: string[]; workspaceId: string | null }

export async function doctor(
  io: CliIo,
  mode: OutputMode,
  version: string,
  configPath: string,
  setup: () => Promise<{ auth: ResolvedAuth; client: PostieHttpClient }>,
) {
  const checks: Check[] = []
  const outcome: { exit: ExitCode } = { exit: 0 }
  function add(name: Step, status: Check['status'], reason: string, code: ExitCode = 0) {
    checks.push({ name, status, reason, next: steps[name] })
    outcome.exit ||= code
  }
  function failure(name: Step, error: unknown) {
    const code = error instanceof CliError ? error.exitCode : EXIT_CODES.unexpected
    if (name === 'configuration') return add(name, 'fail', 'Cannot read the selected configuration.', code)
    if (code === EXIT_CODES.unauthenticated)
      return add(name, 'fail', 'Sign-in expired or credential rejected.', code)
    if (code === EXIT_CODES.forbidden || code === EXIT_CODES.notFound) {
      if (name === 'mail' || name === 'dispatch') return add(name, 'warn', 'Product access is limited.')
      return add(name, 'fail', 'Access denied or unavailable.', code)
    }
    add(
      name,
      'fail',
      code === EXIT_CODES.rateLimited
        ? 'Rate limited. Retry later.'
        : 'Service unreachable or unexpected response.',
      code,
    )
  }
  add('version', 'pass', version)
  let step: Step = 'configuration'
  try {
    const { auth, client } = await setup()
    const exposed =
      existsSync(configPath) && process.platform !== 'win32' && (statSync(configPath).mode & 0o077) !== 0
    add(
      step,
      exposed ? 'warn' : 'pass',
      exposed ? 'Restrict profile file permissions to the owner.' : 'Configuration readable.',
    )
    step = 'health'
    const health = await client.requestJson<{ status: string }>({ method: 'GET', path: '/v1/health', auth: false })
    if (health.data.status !== 'ok') throw new Error()
    add(step, 'pass', 'API reachable.')
    step = 'authentication'
    if (!auth.token) {
      add(step, 'fail', 'No credential selected. Sign in or set an API token.', EXIT_CODES.unauthenticated)
    } else {
      const { data: me } = await client.requestJson<Caller>({ method: 'GET', path: '/v1/me' })
      if (!Array.isArray(me.permissions)) throw new Error()
      add(step, 'pass', 'Credential accepted.')
      step = 'workspace'
      let workspace = auth.workspaceId || me.workspaceId
      if (workspace && me.workspaceId && workspace !== me.workspaceId) {
        add(step, 'fail', 'The key belongs to another workspace.', EXIT_CODES.forbidden)
      } else if (!me.workspaceId) {
        let result = await client.requestJson<{ id: string }[]>({ method: 'GET', path: '/v1/workspaces' })
        for (
          let i = 1;
          workspace && result.nextCursor && !result.data.some((w) => w.id === workspace) && i < 5;
          i++
        ) {
          result = await client.requestJson<{ id: string }[]>({
            method: 'GET',
            path: '/v1/workspaces',
            query: { cursor: result.nextCursor },
          })
        }
        if (!workspace && result.data.length === 1 && !result.nextCursor) workspace = result.data[0].id
        if (!workspace)
          add(
            step,
            'fail',
            result.data.length || result.nextCursor
              ? 'Select a workspace with --workspace.'
              : 'No accessible workspace.',
            EXIT_CODES.invalidInput,
          )
        else if (!result.data.some((w) => w.id === workspace)) {
          if (result.nextCursor)
            add(step, 'fail', 'Workspace not verified within five pages.', EXIT_CODES.unavailable)
          else add(step, 'fail', 'Selected workspace unavailable.', EXIT_CODES.notFound)
        }
      }
      if (workspace && !outcome.exit) {
        if (!checks.some((c) => c.name === 'workspace')) add(step, 'pass', 'Workspace selected.')
        const base = '/v1/workspaces/' + encodeURIComponent(workspace)
        for (const product of ['mail', 'dispatch'] as const) {
          if (
            !me.permissions.includes(product + ':read') ||
            (product === 'dispatch' && me.kind === 'service_key')
          ) {
            add(product, 'warn', 'Credential does not grant this read access.')
            continue
          }
          try {
            if (product === 'mail') {
              const { data } = await client.requestJson<{ mailboxes: unknown[] }>({
                method: 'GET',
                path: base + '/mail/capabilities',
              })
              add(
                product,
                data.mailboxes.length ? 'pass' : 'warn',
                data.mailboxes.length ? 'Mailboxes available.' : 'No readable mailboxes.',
              )
            } else {
              const result = await client.requestJson({
                method: 'GET',
                path: base + '/dispatch/items',
                query: { limit: 1 },
              })
              add(
                product,
                result.nextCursor === undefined ? 'warn' : 'pass',
                result.nextCursor === undefined
                  ? 'Server does not confirm paging.'
                  : 'Dispatch listing accessible.',
              )
            }
          } catch (error) {
            failure(product, error)
            if (error instanceof CliError && error.exitCode === EXIT_CODES.unauthenticated) break
          }
        }
      }
    }
  } catch (error) {
    failure(step, error)
  }
  for (const name of Object.keys(steps) as Step[]) {
    if (!checks.some((c) => c.name === name)) add(name, 'skip', 'Prerequisite failed.')
  }
  const failed = checks.find((c) => c.status === 'fail')
  if (mode === 'json') {
    io.stdout(
      JSON.stringify(
        {
          schemaVersion: '1',
          ok: !failed,
          data: { checks },
          ...(failed
            ? {
                error: {
                  code: 'diagnostic_failed',
                  message: failed.reason,
                  retryable: outcome.exit === EXIT_CODES.unavailable || outcome.exit === EXIT_CODES.rateLimited,
                },
              }
            : {}),
        },
        null,
        2,
      ) + '\n',
    )
  } else {
    io.stdout(
      checks
        .map(
          (c) =>
            c.status.toUpperCase().padEnd(5) +
            ' ' +
            c.name +
            '  ' +
            c.reason +
            (c.status === 'warn' || c.status === 'fail' ? '  ' + c.next : ''),
        )
        .join('\n') + '\n',
    )
  }
  return outcome.exit
}
