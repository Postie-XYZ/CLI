import { accessSync, constants, statSync } from 'node:fs'
import { CliError, EXIT_CODES } from '@postie-internal/cli-common/errors'
import type { PostieHttpClient } from '@postie-internal/client/http'
import { writeSuccess, type CliIo, type OutputMode } from '@postie-internal/cli-common/output'

export class Blocked extends CliError {
  constructor(message: string, denied = false) {
    super({
      message,
      code: denied ? 'forbidden' : 'invalid_request',
      exitCode: denied ? EXIT_CODES.forbidden : EXIT_CODES.invalidInput,
    })
  }
}

export function fileSize(path: string) {
  try {
    const stat = statSync(path)
    accessSync(path, constants.R_OK)
    if (stat.isFile()) return stat.size
  } catch {
    /* Do not print private paths. */
  }
  throw new Blocked('A local file is missing or unreadable.')
}

export function preview(io: CliIo, mode: OutputMode, checked: Record<string, unknown>, unknown: string[]) {
  const data = { dryRun: true, command: io.command, checked, blocked: [], unknown }
  writeSuccess(io, mode, {
    data,
    human: () =>
      [
        'Dry run · No changes made',
        ...Object.entries(checked).map(([name, value]) => 'CHECKED  ' + name + '  ' + JSON.stringify(value)),
        ...unknown.map((value) => 'UNKNOWN  ' + value),
      ].join('\n'),
  })
  return EXIT_CODES.ok
}

export function previewFailure(io: CliIo, mode: OutputMode, error: CliError) {
  const reason =
    error instanceof Blocked
      ? error.message
      : ((
          {
            2: 'Check the arguments and selected profile with --help.',
            3: 'Sign in again or check the credential.',
            4: 'Permission denied for this preview.',
            5: 'Required target unavailable.',
            7: 'Rate limited. Retry later.',
            8: 'Service unavailable. Retry later.',
          } as Record<number, string>
        )[error.exitCode] ?? 'Could not verify the requested change.')
  if (mode === 'json')
    io.stdout(
      JSON.stringify({
        schemaVersion: '1',
        ok: false,
        data: { dryRun: true, checked: {}, blocked: [reason], unknown: [] },
        error: { code: error.status ? 'preview_failed' : error.code, message: reason, retryable: error.retryable },
      }) + '\n',
    )
  else io.stderr('Dry run · No changes made\nBLOCKED  ' + reason + '\n')
  return error.exitCode
}

type MailInput = { mailboxId: string; fromAddress: string; to: string; cc: string; bcc: string }
export async function previewSend(
  client: PostieHttpClient,
  io: CliIo,
  mode: OutputMode,
  workspace: string,
  target: MailInput,
  subject: string,
  files: string[],
  bodyFiles: string[],
  immediate: boolean,
  draft: boolean,
) {
  const base = '/v1/workspaces/' + encodeURIComponent(workspace) + '/mail'
  const attachments = files.map(fileSize)
  for (const file of bodyFiles) if (file !== '-') fileSize(file)
  const unknown = ['Final delivery, content rules and approval']
  if (bodyFiles.includes('-')) unknown.push('Body from stdin was left unread')
  if (draft) unknown.push('Saved draft revision and attachments')
  if (files.length) unknown.push('Attachment contents and acceptance')
  const { data } = await client.requestJson<{
    canSend: boolean
    canWrite: boolean
    mailboxes: { id: string; addresses: string[]; canSend: boolean }[]
  }>({ method: 'GET', path: base + '/capabilities' })
  const box = data.mailboxes.find((m) => m.id === target.mailboxId)
  if (!box || !box.canSend || !data.canSend) throw new Blocked('Mailbox unavailable or sending denied.', true)
  if (!box.addresses.some((address) => address.toLowerCase() === target.fromAddress.trim().toLowerCase()))
    throw new Blocked('Sender is not active on this mailbox.')
  if (files.length && !data.canWrite) throw new Blocked('Adding attachments requires mail:write.', true)
  const checked: Record<string, unknown> = {
    workspace,
    ...target,
    subject,
    attachmentCount: attachments.length,
    attachmentBytes: attachments,
    delivery: immediate ? 'immediate' : 'default',
  }
  if (data.canWrite) {
    const { data: rules } = await client.requestJson<{ headers: string[]; footers: string[] }>({
      method: 'POST',
      path: base + '/compose/preview',
      body: target,
    })
    if (rules.headers.length || rules.footers.length)
      checked.ruleBanners = { headers: rules.headers.length, footers: rules.footers.length }
    else unknown.push('No banners returned. Rule evaluation cannot be confirmed')
  } else unknown.push('Rule preview needs mail:write')
  return preview(io, mode, checked, unknown)
}
