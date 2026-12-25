// `postie mail contacts …`: the contacts saved in one mailbox.
import { EXIT_CODES } from '@postie-internal/cli-common/errors'
import { writeSuccess } from '@postie-internal/cli-common/output'
import { flagInt, flagOne, requireFlag, requirePositional } from './args.ts'
import { define, type CommandSpec } from './definition.ts'
import { contactFields, createOnce } from './edits.ts'
import type { MailCommandContext } from './mail.ts'

const saveContact = { command: 'mail contacts save', summary: 'Create a contact, or change one with --id. Fields you leave out stay as they are.', required: ['mailbox'], optional: ['id', 'revision', 'first-name', 'last-name', 'company', 'email', 'phone', 'tag', 'custom-field', 'notes'] }

/** `save` creates or updates. */
export const CONTACT_MULTI_OPERATION_COMMANDS: readonly string[] = [saveContact.command]

export const CONTACT_COMMANDS = {
  listContacts: define({ command: 'mail contacts list', operationId: 'listContacts', summary: 'List the contacts saved in a mailbox, by name.', required: ['mailbox'], optional: ['limit', 'cursor'] }),
  getContact: define({ command: 'mail contacts get', operationId: 'getContact', summary: 'Read one saved contact, including notes and custom fields.', args: ['contactId'], required: ['mailbox'] }),
  createContact: define({ ...saveContact, operationId: 'createContact' }),
  updateContact: define({ ...saveContact, operationId: 'updateContact' }),
  deleteContact: define({ command: 'mail contacts delete', operationId: 'deleteContact', summary: 'Delete a contact for good. In a shared mailbox, only a manager can.', args: ['contactId'], required: ['mailbox', 'yes'], optional: ['revision'] }),
} satisfies Record<string, CommandSpec>

export async function runContactCommand({ client, io, mode, list, wsPath, parsed }: MailCommandContext): Promise<number | null> {
  const [, , verb] = parsed.positionals
  const contacts = await wsPath(`/mail/mailboxes/${encodeURIComponent(requireFlag(parsed, 'mailbox'))}/contacts`)
  const one = (contactId: string) => `${contacts}/${encodeURIComponent(contactId)}`

  if (verb === 'list') {
    await list(contacts)
    return EXIT_CODES.ok
  }
  if (verb === 'get') {
    const res = await client.requestJson({ method: 'GET', path: one(requirePositional(parsed.positionals, 3, 'contactId')) })
    writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
    return EXIT_CODES.ok
  }
  if (verb === 'save') {
    const id = flagOne(parsed, 'id'), fields = contactFields(parsed)
    const save = async () => {
      if (!id) return createOnce(client, contacts, fields, `postie mail contacts list --mailbox ${requireFlag(parsed, 'mailbox')}`)
      const revision = flagInt(parsed, 'revision') ?? (await client.requestJson<{ revision: number }>({ method: 'GET', path: one(id) })).data.revision
      return client.requestJson({ method: 'POST', path: `${one(id)}/update`, body: { ...fields, revision } })
    }
    const res = await save()
    writeSuccess(io, mode, { data: res.data, requestId: res.requestId })
    return EXIT_CODES.ok
  }
  if (verb === 'delete') {
    const contactId = requirePositional(parsed.positionals, 3, 'contactId')
    const res = await client.requestJson({ method: 'POST', path: `${one(contactId)}/delete`, body: { revision: flagInt(parsed, 'revision') } })
    writeSuccess(io, mode, { data: res.data, requestId: res.requestId, human: () => 'Contact deleted.' })
    return EXIT_CODES.ok
  }
  return null
}
