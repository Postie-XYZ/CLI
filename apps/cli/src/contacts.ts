// `postie mail contacts …`: the contacts saved in one mailbox.
import { EXIT_CODES } from '@postie-internal/cli-common/errors'
import { writeSuccess } from '@postie-internal/cli-common/output'
import { requireFlag, requirePositional } from './args.ts'
import { define, type CommandSpec } from './definition.ts'
import type { MailCommandContext } from './mail.ts'

export const CONTACT_COMMANDS = {
  listContacts: define({ command: 'mail contacts list', operationId: 'listContacts', summary: 'List the contacts saved in a mailbox, by name.', required: ['mailbox'], optional: ['limit', 'cursor'] }),
  getContact: define({ command: 'mail contacts get', operationId: 'getContact', summary: 'Read one saved contact, including notes and custom fields.', args: ['contactId'], required: ['mailbox'] }),
} satisfies Record<string, CommandSpec>

export async function runContactCommand({ client, io, mode, list, wsPath, parsed }: MailCommandContext): Promise<number | null> {
  const [, , verb] = parsed.positionals
  const contacts = await wsPath(`/mail/mailboxes/${encodeURIComponent(requireFlag(parsed, 'mailbox'))}/contacts`)

  if (verb === 'list') {
    await list(contacts)
    return EXIT_CODES.ok
  }
  if (verb === 'get') {
    const contactId = requirePositional(parsed.positionals, 3, 'contactId')
    const res = await client.requestJson({ method: 'GET', path: `${contacts}/${encodeURIComponent(contactId)}` })
    writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
    return EXIT_CODES.ok
  }
  return null
}
