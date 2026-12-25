import { API_FOLDERS, API_MAIL_ACTIONS, API_OPERATIONS, SCHEMA_FIELDS, type ApiOperationId } from '@postie-internal/client/contract'
import { invalidInput } from '@postie-internal/cli-common/errors'
import { eventRange, startOfDay } from './dates.ts'
import { checkEdit } from './edits.ts'

export const globalValues: Record<string, string> = {
  profile: 'name',
  workspace: 'id',
  'api-url': 'url',
  timeout: 'ms',
}

export const globals: Record<string, string> = {
  json: 'Print JSON (automatic when piped or in agent mode)',
  profile: 'Use a saved profile and its server',
  'api-url': 'Server for login, import or a one-off API key',
  workspace: 'Choose a workspace by ID',
  timeout: 'Request timeout in milliseconds (default 15000)',
}

const options: Record<string, string> = {
  ...globals,
  'dry-run': 'Preview only. Never sends, uploads or creates a link.',
  'client-id': 'WorkOS client ID for a custom server',
  'no-browser': 'Print the link without opening a browser',
  'token-stdin': 'Read the API key from standard input',
  check: 'Test each profile against its own server',
  replace: 'Overwrite a saved profile that holds a different account',
  remote: 'Fetch the schema from the server',
  limit: 'Maximum number of results',
  cursor: 'Continue from the previous page',
  mailbox: 'Mailbox ID or active address (address lookup needs mail:read)',
  fields: 'Comma-separated result fields',
  all: 'Follow pages until complete or capped',
  'max-items': 'Stop after this many items in total',
  resume: 'Resume a partial page with the same filters and limit',
  jsonl: 'Stream one JSON object per line. Check the exit status',
  folder: 'Mail folder to search',
  'label-id': 'Mailbox label ID',
  'label-scope': 'Include sublabels (with_sublabels) or only the label itself (direct)',
  'source-label-id': 'Label to move mail from',
  'thread-id': 'Limit results to a conversation',
  q: 'Search text',
  since: 'Only mail received since today, yesterday or a date (YYYY-MM-DD), in local time. Follows pages until older mail',
  out: 'Local destination path',
  disposition: 'Download as attachment or inline',
  mode: 'Choose reply, reply_all or forward',
  yes: 'Confirm this operation',
  confirm: 'Confirm permanent deletion',
  action: API_MAIL_ACTIONS.join(', '),
  message: 'Target a message (repeatable)',
  thread: 'Target a conversation (repeatable)',
  'targets-json': 'JSON array instead of mailbox and message or thread flags',
  until: 'Wake time as an ISO date or Unix milliseconds',
  id: 'Existing draft ID to update',
  revision: 'Current revision of the draft',
  from: 'Sender address',
  to: 'Recipient addresses, separated by commas',
  cc: 'Copy recipients',
  bcc: 'Blind copy recipients',
  subject: 'Message subject',
  body: 'Inline text (alias --body-text, converts literal \\n to line breaks)',
  'body-file': 'Read text from a file or - for stdin',
  'body-html': 'Supply explicit HTML',
  'body-html-file': 'Read HTML from a file or - for stdin',
  plain: 'Use plain text only, without HTML',
  'reply-to': 'Message ID to reply to',
  'forward-of': 'Message ID to forward',
  'forward-source-mailbox': 'Mailbox ID of the forwarded message',
  'quote-include-attachments': 'Include attachments from the quoted message',
  signature: 'Mailbox signature ID (alias --signature-id)',
  attach: 'Attach a file (repeatable, incompatible with --draft-id)',
  file: 'Local file to attach',
  filename: 'Override the attachment name',
  'mime-type': 'Override the file type',
  'image-size': 'original, large, medium or small',
  'operation-id': 'Reuse a send ID for safe retries',
  'draft-id': 'Send an existing draft',
  'draft-version': 'Version of the draft to send',
  immediate: 'Skip the undo-send delay',
  space: 'Dispatch space ID',
  name: 'Override the uploaded filename',
  trash: 'List items in Trash',
  shared: 'List items shared with you',
  force: 'Replace an existing local file',
  access: 'Choose anyone, password or email',
  days: 'Days until the link expires (default 14)',
  'password-stdin': 'Read the link password from stdin for password access',
  calendar: 'Only events in this calendar (ID from "postie mail calendars list")',
  'original-start': 'Which date of a repeating event, as "Original start" in the events list. Without it, the first date',
  'first-name': 'First name',
  'last-name': 'Last name',
  company: 'Company',
  email: 'Address with an optional label, such as "ann@example.com (work)" (repeatable, default address first)',
  phone: 'Number with an optional label, such as "+44 20 7946 0000 (work)" (repeatable)',
  tag: 'Tag (repeatable)',
  'custom-field': 'Extra detail as LABEL=VALUE (repeatable)',
  notes: 'Notes',
  title: 'Event title',
  start: 'Date and time such as 2026-12-01T09:30, or a date alone for an all-day event',
  end: 'As --start. For an all-day event, its last day',
  'time-zone': 'Time zone such as Europe/London (default for a new event: this computer\'s). Required if this computer is set to UTC',
  location: 'Where it is',
  'video-link': 'Link to the video call',
  busy: 'yes or no: whether it blocks your time',
  private: 'yes or no: whether colleagues see only that you are busy',
  repeat: 'daily, weekly, monthly, yearly or none. For other patterns, a calendar rule such as "FREQ=WEEKLY;BYDAY=MO,WE"',
  guest: 'Person to invite, such as ann@example.com or "Ann <ann@example.com>" (repeatable). They are emailed',
  scope: 'For a repeating event: this (only that date), following (that date and later) or all',
  'drop-changes': 'Agree to lose dates changed on their own that no longer fit the new pattern',
}

/** Where a shared flag means something else, or needs more said, in one command. */
const described: Record<string, Record<string, string>> = {
  'mail contacts save': {
    id: 'Contact to change. Leave out to create one',
    revision: 'Save only if the contact still has this revision',
  },
  'mail contacts delete': { revision: 'Delete only if the contact still has this revision' },
  'mail calendars events save': {
    id: 'Event to change. Leave out to create one',
    revision: 'Save only if the event still has this revision',
    calendar: 'Calendar to put it in (ID from "postie mail calendars list")',
    'original-start': 'Which date of a repeating event to change, as "Original start" in the events list',
    yes: 'Confirm emailing the guests',
  },
  'mail calendars events delete': {
    revision: 'Delete only if the event still has this revision',
    'original-start': 'Which date of a repeating event to delete, as "Original start" in the events list',
  },
}

const argumentsByName: Record<string, [string, string]> = {
  shell: ['bash, zsh, fish or powershell', 'bash'],
  profile: ['Saved profile name', 'work'],
  newProfile: ['New name for the profile', 'personal'],
  remotePath: ['Absolute Dispatch path', '/Reports/report.pdf'],
  path: ['Local file to upload', 'report.pdf'],
  name: ['New folder name', 'Reports'],
  messageId: ['Message ID', 'msg_123'],
  attachmentId: ['Attachment ID', 'att_123'],
  draftId: ['Draft ID', 'draft_123'],
  outboxId: ['Outbox item ID', 'out_123'],
  operationId: ['Send operation ID', 'op_123'],
  undoToken: ['Token returned by a mail action', 'token_123'],
  itemId: ['Dispatch item ID', 'item_123'],
  sessionId: ['Unfinished upload ID', 'session_123'],
  linkId: ['Share link ID', 'link_123'],
  contactId: ['Contact ID', 'contact_123'],
  eventId: ['Event ID', 'event_123'],
}

const examples: Record<string, string[]> = {
  'auth import': ['--profile work --token-stdin < key.txt'],
  'auth list': ['--check'],
  'mail messages list': ['--mailbox me@example.com --since today', '--mailbox mb_123 --q "meeting notes"', '--mailbox me@example.com --fields id,subject --all --max-items 50'],
  'mail messages attachments get': ['msg_123 att_123 --out report.pdf'],
  'mail messages delete-forever': ['msg_123 --confirm --yes'],
  'mail contacts list': ['--mailbox me@example.com', '--mailbox me@example.com --fields name,emails --all'],
  'mail contacts get': ['contact_123 --mailbox me@example.com'],
  'mail contacts save': ['--mailbox me@example.com --first-name Ann --last-name Lee --email "ann@example.com (work)"', '--mailbox me@example.com --id contact_123 --company Acme'],
  'mail contacts delete': ['contact_123 --mailbox me@example.com --yes'],
  'mail calendars events list': ['', '--from today --to tomorrow', '--from 2026-12-01 --to 2026-12-31 --calendar cal_123'],
  'mail calendars events get': ['event_123', 'event_123 --original-start 2026-12-07T09:30'],
  'mail calendars events save': [
    '--calendar cal_123 --title Lunch --start 2026-12-01T12:30 --end 2026-12-01T13:30',
    '--calendar cal_123 --title Holiday --start 2026-12-24 --end 2026-12-28',
    '--calendar cal_123 --title "Team call" --start 2026-12-07T09:30 --end 2026-12-07T10:00 --repeat weekly --guest ann@example.com --yes',
    '--id event_123 --start 2026-12-01T13:00',
    '--id event_123 --original-start 2026-12-14T09:30 --scope this --title "Short call"',
  ],
  'mail calendars events delete': ['event_123 --yes', 'event_123 --original-start 2026-12-14T09:30 --scope this --yes'],
  'mail labels list': ['--mailbox mb_123'],
  'mail signatures list': ['--mailbox mb_123'],
  'mail actions run': ['--action read --mailbox mb_123 --message msg_123'],
  'mail actions mark-all-read': ['--mailbox mb_123 --folder inbox'],
  'mail actions snooze': ['--mailbox mb_123 --thread th_123 --until 2030-01-01T09:00:00Z'],
  'mail actions unsnooze': ['--mailbox mb_123 --thread th_123'],
  'mail drafts save': ['--mailbox mb_123 --subject "Meeting notes"'],
  'mail drafts attachments add': ['draft_123 --file report.pdf'],
  'mail drafts attachments get': ['draft_123 att_123 --out report.pdf'],
  'mail send': ['--dry-run --mailbox me@example.com --from me@example.com --to team@example.com', '--yes --mailbox mb_123 --from me@example.com --to team@example.com --subject Hello --body "Hi there"'],
  'dispatch list': ['--folder /Reports --fields id,name --all', '--shared --limit 25'],
  'dispatch info': ['/Reports/2026/report.pdf'],
  'dispatch resolve': ['/Reports/2026'],
  'dispatch upload': ['report.pdf', 'report.pdf --folder /Documents', 'report.pdf --name "Annual Report.pdf"'],
  'dispatch share-links create': ['item_123 --access email --to team@example.com --days 7'],
}

const values: Record<string, string> = {
  ...globalValues,
  space: 'ID',
  folder: 'FOLDER',
  q: 'QUERY',
  since: 'DATE',
  out: 'PATH',
  name: 'NAME',
  'mime-type': 'TYPE',
  access: 'ACCESS',
  days: 'N',
  to: 'ADDRS',
  limit: 'N',
  fields: 'LIST',
  'max-items': 'N',
  resume: 'TOKEN',
  cursor: 'C',
  mailbox: 'ID',
  'label-id': 'ID',
  'label-scope': 'SCOPE',
  'thread-id': 'ID',
  disposition: 'DISPOSITION',
  mode: 'MODE',
  action: 'KIND',
  message: 'ID',
  thread: 'ID',
  'targets-json': 'JSON',
  'source-label-id': 'ID',
  until: 'epochMs|ISO',
  id: 'ID',
  revision: 'N',
  from: 'ADDR',
  cc: 'ADDRS',
  bcc: 'ADDRS',
  subject: 'TEXT',
  body: 'TEXT',
  'body-file': 'PATH|-',
  'body-html': 'HTML',
  'body-html-file': 'PATH|-',
  signature: 'ID',
  'reply-to': 'ID',
  'forward-of': 'ID',
  'forward-source-mailbox': 'ID',
  file: 'path',
  filename: 'NAME',
  'image-size': 'SIZE',
  'draft-id': 'ID',
  'draft-version': 'N',
  attach: 'PATH',
  'operation-id': 'ID',
  'client-id': 'ID',
  calendar: 'ID',
  'original-start': 'DATE',
  'first-name': 'NAME',
  'last-name': 'NAME',
  company: 'NAME',
  email: 'ADDR',
  phone: 'NUMBER',
  tag: 'TAG',
  'custom-field': 'LABEL=VALUE',
  notes: 'TEXT',
  title: 'TEXT',
  start: 'TIME',
  end: 'TIME',
  'time-zone': 'ZONE',
  location: 'TEXT',
  'video-link': 'URL',
  busy: 'yes|no',
  private: 'yes|no',
  repeat: 'RULE',
  guest: 'ADDR',
  scope: 'SCOPE',
}

export const shells = ['bash', 'zsh', 'fish', 'powershell']
const choices: Record<string, string[]> = {
  action: [...API_MAIL_ACTIONS],
  mode: ['reply', 'reply_all', 'forward'],
  'label-scope': ['with_sublabels', 'direct'],
  disposition: ['attachment', 'inline'],
  access: ['anyone', 'password', 'email'],
  busy: ['yes', 'no'],
  private: ['yes', 'no'],
  scope: ['this', 'following', 'all'],
  'image-size': ['original', 'large', 'medium', 'small'],
}
const aliases: Record<string, string[]> = {
  body: ['body-text'],
  signature: ['signature-id'],
  help: ['h'],
  version: ['V'],
}
const limits: Record<string, number> = {
  'mail messages list': 25,
  'workspaces list': 100,
  'mail recipients list': 20,
  'mail outbox list': 50,
  'mail contacts list': 100,
}
const collections: Record<string, string[]> = {
  'mail messages list': [...SCHEMA_FIELDS.MessageSummary],
  'mail mailboxes list': [...SCHEMA_FIELDS.Mailbox],
  'workspaces list': [...SCHEMA_FIELDS.Workspace],
  'dispatch list': [...SCHEMA_FIELDS.DispatchItem],
  'mail contacts list': [...SCHEMA_FIELDS.Contact],
}

const exclusions = [
  ['cursor', 'resume'],
  ['since', 'cursor'],
  ['since', 'resume'],
  ['jsonl', 'json'],
  ['trash', 'shared'],
  ['body', 'body-file'],
  ['body-html', 'body-html-file'],
  ['plain', 'body-html'],
  ['plain', 'body-html-file'],
  ['attach', 'draft-id'],
  ['targets-json', 'message'],
  ['targets-json', 'thread'],
  ['targets-json', 'mailbox'],
]
const localWrites = [
  'auth login',
  'auth import',
  'auth logout',
  'auth use',
  'auth rename',
  'dispatch download',
  'mail messages attachments get',
  'mail drafts attachments get',
]

interface Definition {
  command: string
  operationId?: ApiOperationId
  summary: string
  args?: string[]
  required?: string[]
  optional?: string[]
}

export type CommandSpec = ReturnType<typeof define>

export function define({ command, operationId, summary, args = [], required = [], optional = [] }: Definition) {
  const operation = API_OPERATIONS.find((op) => op.operationId === operationId)
  const positional = args.map((token) => {
    const name = token.replace(/\.\.\.$/, '')
    return {
      name,
      required: true,
      repeatable: token.endsWith('...'),
      description: name === 'itemId' && optional.includes('space') ? 'Dispatch item ID or absolute path' : argumentsByName[name][0],
      type: name === 'path' ? 'file' : 'string',
      choices: name === 'shell' ? shells : [],
    }
  })
  // Everywhere else --from and --to are email addresses.
  const listsEvents = command === 'mail calendars events list'
  // Contact access is enough to look up their mailbox.
  const usesContacts = command.startsWith('mail contacts ')
  const supportsDryRun = ['mail send', 'dispatch upload', 'dispatch share-links create'].includes(command)
  const selectableFields = collections[command]
  const local = [...required, ...optional]
  if (supportsDryRun) local.push('dry-run')
  if (selectableFields) {
    local.push('fields', 'max-items', 'resume', 'jsonl')
    if (local.includes('cursor')) local.push('all')
  }
  const inherited =
    command === 'completion'
      ? ['help', 'version']
      : [...Object.keys(globals), 'help', 'version'].filter((key) => !local.includes(key))
  const flags = [...local, ...inherited].map((name) => {
    const value = listsEvents && ['from', 'to'].includes(name) ? 'DATE' : values[name]
    const allowed =
      name === 'folder' && !command.startsWith('dispatch ') ? [...API_FOLDERS] : (choices[name] ?? [])
    let description = described[command]?.[name] ?? options[name]
    if (name === 'space' && args.includes('itemId')) description = 'Space for an absolute path (lookup needs dispatch:read)'
    if (command === 'doctor' && name === 'timeout') description = 'Per-request timeout (default 5000 ms, maximum 10000 ms)'
    if (name === 'dry-run' && command === 'mail send') description = 'Preview only, even with --yes. Requires Mail read and send access.'
    if (name === 'dry-run' && command === 'dispatch upload') description = 'Check the file and destination without uploading. Requires read and add access.'
    if (name === 'dry-run' && command === 'dispatch share-links create') description = 'Check sharing without publishing a link or reading a password.'
    if (name === 'fields') description += ' (' + selectableFields.join(', ') + ')'
    if (command === 'dispatch list' && name === 'limit') description = 'Request one page of 1–100 items'
    if (command === 'dispatch list' && name === 'cursor') description = 'Continue with the same --limit and filters'
    if (name === 'folder' && allowed.length) description = 'Mail folder: ' + allowed.join(', ')
    if (name === 'folder' && command.startsWith('dispatch '))
      description = 'Folder ID or absolute path such as /Reports'
    if (name === 'out' && command === 'dispatch download') description = 'Local path or - for stdout'
    if (name === 'to' && command === 'dispatch share-links create')
      description = 'Allowed addresses for email access (repeatable)'
    if (name === 'profile' && ['auth import', 'auth login'].includes(command))
      description = 'Name for the saved profile'
    if (listsEvents && name === 'from') description = 'First day: today, tomorrow, yesterday or YYYY-MM-DD (default today)'
    if (listsEvents && name === 'to') description = 'Last day, included (default six days after --from, at most 100 days in all)'
    if (usesContacts && name === 'mailbox') description = 'Mailbox ID or active address'
    if (name === 'help') description = 'Show this help'
    if (name === 'version') description = 'Show the CLI version'
    const type = !value
      ? 'boolean'
      : ['N', 'ms'].includes(value)
        ? 'integer'
        : value.toUpperCase().startsWith('PATH')
          ? 'file'
          : 'string'
    return {
      name,
      description,
      type,
      value,
      aliases: aliases[name] ?? [],
      choices: allowed,
      required: required.includes(name),
      global: inherited.includes(name),
      repeatable:
        ['attach', 'message', 'thread', 'email', 'phone', 'tag', 'custom-field', 'guest'].includes(name) || (name === 'to' && command === 'dispatch share-links create'),
      default: name === 'timeout' ? (command === 'doctor' ? 5000 : 15000) : name === 'days' ? 14 : name === 'limit' ? limits[command] : undefined,
      maximum: name === 'limit' ? (command === 'mail recipients list' ? 50 : 100) : undefined,
    }
  })
  const usage = [
    'postie',
    command,
    ...positional.map((a) => `<${a.name}>${a.repeatable ? '...' : ''}`),
    ...flags
      .filter((o) => !o.global)
      .map((o) => {
        const flag = '--' + o.name + (o.value ? ' ' + o.value : '')
        return o.required ? flag : '[' + flag + ']' + (o.repeatable ? '...' : '')
      }),
  ].join(' ')
  const samples = examples[command] ?? [positional.map((a) => argumentsByName[a.name][1]).join(' ')]
  const writesServer = operation?.method === 'POST' && !['mail messages batch-get'].includes(command)
  const conditionalPermissions = {
    ...(command === 'mail send' ? { attach: API_OPERATIONS.find(op => op.operationId === 'addDraftAttachment')?.permission } : {}),
    ...(local.includes('mailbox') && !usesContacts ? { mailboxAddress: 'mail:read' } : {}),
    ...(command === 'dispatch share-links create' ? { absolutePath: 'dispatch:read' } : {}),
    // Changing something reads it first.
    ...(command === 'mail contacts save' ? { id: 'contacts:read' } : {}),
    ...(command === 'mail calendars events save' ? { id: 'calendar:read' } : {}),
  }
  return {
    command,
    operationId,
    summary,
    usage: command === 'mail send' ? usage.replace('--yes', '(--yes | --dry-run)').replace(' [--dry-run]', '') : usage,
    selectableFields,
    arguments: positional,
    options: flags,
    examples: samples.map((sample) => ('postie ' + command + ' ' + sample).trimEnd()),
    permissions: [
      ...(command === 'mail calendars events delete' ? ['calendar:read'] : []),
      ...(operation?.permission && operation.permission !== 'any' ? [operation.permission] : []),
    ],
    conditionalPermissions: Object.keys(conditionalPermissions).length ? conditionalPermissions : undefined,
    mutates: writesServer || localWrites.includes(command),
    supportsDryRun,
    ...(supportsDryRun
      ? {
          dryRun: {
            waives: command === 'mail send' ? ['yes'] : command === 'dispatch share-links create' ? ['password-stdin'] : [],
            readPermission:
              command === 'mail send'
                ? 'mail:read'
                : command === 'dispatch upload'
                  ? 'dispatch:read'
                  : 'dispatch:share',
          },
        }
      : {}),
    conflicts: exclusions.filter((pair) => pair.every((name) => local.includes(name) || inherited.includes(name))),
    requiresTargets: local.includes('targets-json'),
    requiresByAccess:
      command === 'dispatch share-links create' ? { email: 'to', password: 'password-stdin' } : undefined,
  }
}

export function shortUsage(spec: CommandSpec): string {
  const [required, optional] = spec.usage.split(' [')
  const targets = spec.requiresTargets
    ? ' (--mailbox ID (--message ID | --thread ID)... | --targets-json JSON)'
    : ''
  return required + targets + (optional ? ' [options]' : '')
}

// Accept one insertion, deletion, substitution or adjacent transposition only.
export function suggestion(input: string, choices: string[], prefix = ''): string {
  if (input.length < 2) return ''
  const matches = [...new Set(choices)].filter((choice) => {
    if (Math.abs(choice.length - input.length) > 1 || choice === input) return false
    let i = 0
    while (choice[i] === input[i]) i++
    if (choice.length !== input.length) {
      return (
        choice.slice(i + Number(choice.length > input.length)) ===
        input.slice(i + Number(input.length > choice.length))
      )
    }
    return (
      choice.slice(i + 1) === input.slice(i + 1) ||
      (choice[i] === input[i + 1] && choice[i + 1] === input[i] && choice.slice(i + 2) === input.slice(i + 2))
    )
  })
  return matches.length === 1 ? ` Did you mean "${prefix}${matches[0]}"?` : ''
}

export function validate(
  spec: CommandSpec,
  parsed: { positionals: string[]; flags: Map<string, string[]>; booleans: Set<string> },
) {
  const args = parsed.positionals.slice(spec.command.split(' ').length)
  const missing = spec.arguments[args.length]
  if (missing) throw invalidInput(`Missing required argument <${missing.name}>.`)
  if (args.length > spec.arguments.length && !spec.arguments.at(-1)?.repeatable)
    throw invalidInput('Too many arguments.')
  for (const [index, arg] of spec.arguments.entries()) {
    if (arg.choices.length && !arg.choices.includes(args[index]))
      throw invalidInput(`Choose ${arg.choices.join(', ')}.`)
  }
  const seen = new Set<string>()
  for (const key of [...parsed.flags.keys(), ...parsed.booleans]) {
    if (key === 'env') continue // Dedicated migration message.
    const flag = spec.options.find((o) => o.name === key || o.aliases.includes(key))
    if (!flag)
      throw invalidInput(
        `--${key} is not valid for "postie ${spec.command}".${suggestion(
          key,
          spec.options.map((o) => o.name),
          '--',
        )}`,
      )
    const list = parsed.flags.get(key) ?? []
    if (!flag.repeatable && (list.length > 1 || seen.has(flag.name)))
      throw invalidInput(`Pass --${flag.name} only once.`)
    seen.add(flag.name)
    if (flag.required && flag.value && !list[0]) throw invalidInput(`Missing required flag --${key}.`)
    if (key === 'since') startOfDay(list[0] ?? '', Date.now())
    if (key === 'operation-id' && (!list[0] || list[0].length > 200))
      throw invalidInput('Use an operation ID of 1 to 200 characters.')
    if (flag.choices.length && !flag.choices.includes(list[0]))
      throw invalidInput(`Choose --${key} ${flag.choices.join('|')}.`)
    if (flag.maximum && (Number(list[0]) < 1 || Number(list[0]) > flag.maximum))
      throw invalidInput(`--${key} must be between 1 and ${flag.maximum}.`)
    if (flag.type === 'integer' && (!list[0].trim() || !Number.isSafeInteger(Number(list[0]))))
      throw invalidInput(`--${key} must be an integer.`)
  }
  if (seen.has('max-items') && Number(parsed.flags.get('max-items')?.[0]) < 1)
    throw invalidInput('--max-items must be positive.')
  if (seen.has('fields')) {
    const keys = parsed.flags.get('fields')![0].split(',').map(key => key.trim())
    if (new Set(keys).size !== keys.length || keys.some(key => !spec.selectableFields.includes(key)))
      throw invalidInput('Choose distinct fields from ' + spec.selectableFields.join(', ') + '.')
  }
  for (const flag of spec.options) {
    if (!flag.required || seen.has(flag.name)) continue
    if (spec.command === 'mail send' && flag.name === 'yes' && seen.has('dry-run')) continue
    if (spec.command === 'mail messages delete-forever')
      throw invalidInput(
        'Permanent deletion is irreversible. Pass both --confirm and --yes to proceed.',
        'confirmation_required',
      )
    if (['yes', 'confirm'].includes(flag.name))
      throw invalidInput(`Confirmation requires --${flag.name}.`, 'confirmation_required')
    throw invalidInput(`Missing required flag --${flag.name}.`)
  }
  if (['mail contacts save', 'mail calendars events save', 'mail calendars events delete'].includes(spec.command)) checkEdit(spec.command, parsed)
  if (spec.command === 'mail calendars events list')
    eventRange(parsed.flags.get('from')?.[0], parsed.flags.get('to')?.[0], Date.now())
  for (const [a, b] of spec.conflicts) {
    if (seen.has(a) && seen.has(b)) throw invalidInput(`Cannot combine --${a} with --${b}.`)
  }
  if (parsed.flags.get('body-file')?.[0] === '-' && parsed.flags.get('body-html-file')?.[0] === '-') {
    throw invalidInput('Only one body can use stdin.')
  }
  if (
    spec.requiresTargets &&
    !seen.has('targets-json') &&
    (!seen.has('mailbox') || !(seen.has('message') || seen.has('thread')))
  ) {
    throw invalidInput('Pass --mailbox with --message or --thread, or use --targets-json.')
  }
  for (const [access, key] of Object.entries(spec.requiresByAccess ?? {})) {
    const selected = parsed.flags.get('access')?.[0]
    if (selected !== access && seen.has(key)) throw invalidInput(`--${key} requires --access ${access}.`)
    if (key === 'password-stdin' && seen.has('dry-run')) continue
    if (selected === access && !seen.has(key)) throw invalidInput(`--access ${access} requires --${key}.`)
  }
}
