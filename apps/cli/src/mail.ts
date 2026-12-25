// `postie mail …`: Postie Mail over the /v1 API.
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { basename, extname } from 'node:path'
import { validRecipientLists } from '@postie-internal/client/validation'
import type { PostieHttpClient } from '@postie-internal/client/http'
import type { ResolvedAuth } from '@postie-internal/client/profiles'
import { CliError, EXIT_CODES, invalidInput } from '@postie-internal/cli-common/errors'
import { writeSuccess, type CliIo, type OutputMode } from '@postie-internal/cli-common/output'
import { quote, clean } from '@postie-internal/cli-common/terminal'
import { CALENDAR_COMMANDS, CALENDAR_MULTI_OPERATION_COMMANDS, runCalendarCommand } from './calendars.ts'
import { CONTACT_COMMANDS, CONTACT_MULTI_OPERATION_COMMANDS, runContactCommand } from './contacts.ts'
import { define, type CommandSpec } from './definition.ts'
import { Blocked, previewSend } from './preview.ts'
import type { ListReader } from './lists.ts'
import { flagAll, flagInt, flagOne, requireFlag, requirePositional, type ParsedArgs } from './args.ts'
import { startOfDay } from './dates.ts'

/** `mail send` also runs the outgoing-rules preview for --dry-run. */
export const MAIL_MULTI_OPERATION_COMMANDS: readonly string[] = ['mail send', ...CONTACT_MULTI_OPERATION_COMMANDS, ...CALENDAR_MULTI_OPERATION_COMMANDS]

export const MAIL_COMMANDS = {
  getMailCapabilities: define({ command: 'mail capabilities', operationId: 'getMailCapabilities', summary: 'Show what this credential can read, write and send.' }),
  listMailboxes: define({ command: 'mail mailboxes list', operationId: 'listMailboxes', summary: 'List readable mailboxes in a workspace.' }),
  listMessages: define({ command: 'mail messages list', operationId: 'listMessages', summary: 'List or search messages in a mailbox.', required: ['mailbox'], optional: ['folder', 'label-id', 'label-scope', 'thread-id', 'q', 'since', 'limit', 'cursor'] }),
  getMessage: define({ command: 'mail messages get', operationId: 'getMessage', summary: 'Read one message body, recipients and attachments.', args: ['messageId'] }),
  getMessageBatch: define({ command: 'mail messages batch-get', operationId: 'getMessageBatch', summary: 'Read up to 25 messages at once, as originals where Postie kept them.', args: ['messageId...'] }),
  getAttachment: define({ command: 'mail messages attachments get', operationId: 'getAttachment', summary: 'Download one message attachment.', args: ['messageId', 'attachmentId'], required: ['out'], optional: ['disposition'] }),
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
  sendMail: define({ command: 'mail send', operationId: 'sendMail', summary: 'Preview with --dry-run or send with --yes and retry protection.', required: ['yes', 'mailbox', 'from'], optional: ['to', 'cc', 'bcc', 'subject', 'body', 'body-file', 'body-html', 'body-html-file', 'reply-to', 'forward-of', 'forward-source-mailbox', 'quote-include-attachments', 'draft-id', 'draft-version', 'attach', 'signature', 'plain', 'operation-id', 'immediate'] }),
  // `mail send --dry-run` runs the outgoing-rules preview.
  previewCompose: define({ command: 'mail send', operationId: 'previewCompose', summary: 'Preview with --dry-run or send with --yes and retry protection.', required: ['yes', 'mailbox', 'from'], optional: ['to', 'cc', 'bcc', 'subject', 'body', 'body-file', 'body-html', 'body-html-file', 'reply-to', 'forward-of', 'forward-source-mailbox', 'quote-include-attachments', 'draft-id', 'draft-version', 'attach', 'signature', 'plain', 'operation-id', 'immediate'] }),
  getSendStatus: define({ command: 'mail deliveries get', operationId: 'getSendStatus', summary: 'Show what happened to a send: waiting, delivered or failed.', args: ['operationId'] }),
  cancelPendingSend: define({ command: 'mail deliveries cancel', operationId: 'cancelPendingSend', summary: 'Stop a send during its undo window, before it goes out.', args: ['operationId'] }),
  ...CONTACT_COMMANDS,
  ...CALENDAR_COMMANDS,
} satisfies Record<string, CommandSpec>

export interface MailCommandContext {
  client: PostieHttpClient
  io: CliIo
  mode: OutputMode
  list: ListReader
  wsPath: (suffix: string) => Promise<string>
  resolveWorkspaceId: () => Promise<string>
  parsed: ParsedArgs
  agent: boolean
  auth: ResolvedAuth
  now: () => number
  /** The --api-url flag, used to tell people how to check an unconfirmed send. */
  explicitApiUrl: string | undefined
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

/** Runs one `postie mail …` command, or returns null when the subcommand is unknown. */
export async function runMailCommand(ctx: MailCommandContext): Promise<number | null> {
  const { client, io, mode, list, wsPath, resolveWorkspaceId, parsed, agent, auth, explicitApiUrl } = ctx
  const flag = (name: string) => flagOne(parsed, name)
  const has = (name: string) => parsed.booleans.has(name)
    const mailArgs = parsed.positionals.slice(1)
    const [mCmd, mSub, mSub2] = mailArgs

    if (mCmd === 'capabilities') {
      const res = await client.requestJson({ method: 'GET', path: await wsPath('/mail/capabilities') })
      writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
      return EXIT_CODES.ok
    }

    if (mCmd === 'contacts') return await runContactCommand(ctx)
    if (mCmd === 'calendars') return await runCalendarCommand(ctx)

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
        const since = flag('since')
        await list(await wsPath(`/mail/mailboxes/${encodeURIComponent(mailboxId)}/messages`), {
          folder: flag('folder'), labelId: flag('label-id'), labelScope: flag('label-scope'), threadId: flag('thread-id'), q: flag('q'),
        }, undefined, since === undefined ? undefined : startOfDay(since, ctx.now()))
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
      if (mSub === 'attachments' && mSub2 === 'get') {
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

    // --- Drafts ---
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
        const lookup = ['postie mail deliveries get', ...context, '--', quote(operationId)].join(' ')
        throw new CliError({
          operationId, code: error?.code ?? 'unavailable', requestId: error?.requestId,
          exitCode: error?.exitCode ?? EXIT_CODES.unavailable, retryable: false,
          message: `Delivery status unknown. Check with "${lookup}". Do not resend until confirmed.`,
        })
      })
      writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
      return EXIT_CODES.ok
    }

    if (mCmd === 'deliveries') {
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
  return null
}
