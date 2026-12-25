import { type CommandSpec, globals, globalValues, shortUsage } from './definition.ts'

const groups: Record<string, string> = {
  auth: 'Manage sign-in and saved profiles.',
  workspaces: 'Find available workspaces.',
  mail: 'Read, organise, draft and send mail, and manage contacts and calendars.',
  'mail mailboxes': 'Find readable mailboxes.',
  'mail messages': 'Find, read and manage messages.',
  'mail messages attachments': 'Download message attachments.',
  'mail contacts': 'Find, save and delete the contacts in a mailbox.',
  'mail calendars': 'Browse calendars and manage events.',
  'mail calendars events': 'See what is on, and add, change or delete events.',
  'mail labels': 'Browse mailbox labels.',
  'mail signatures': 'Browse mailbox signatures.',
  'mail recipients': 'Find recipient addresses.',
  'mail outbox': 'Review pending and failed sends.',
  'mail actions': 'Change, snooze or undo actions on messages.',
  'mail drafts': 'Manage drafts and attachments.',
  'mail drafts attachments': 'Manage attachments on a draft.',
  'mail deliveries': 'Check or cancel a send.',
  dispatch: 'Manage files, folders and sharing in Dispatch.',
  'dispatch spaces': 'Find Dispatch spaces.',
  'dispatch share-links': 'Manage share links.',
}

type Row = [string, string]

function section(title: string, rows: Row[]): string[] {
  if (!rows.length) return []
  const width = Math.max(...rows.map(([label]) => label.length))
  return ['', title + ':', ...rows.map(([label, description]) => '  ' + label.padEnd(width) + '  ' + description)]
}

function globalHelp(local: Set<string>, spec?: CommandSpec): string[] {
  const rows: Row[] = []
  for (const [key, value] of Object.entries(globals)) {
    const argument = globalValues[key]
    if (!local.has(key)) rows.push([argument ? `--${key} <${argument}>` : `--${key}`, spec?.options.find(o => o.name === key)?.description ?? value])
  }
  rows.push(['-V, --version', 'Show the CLI version'], ['-h, --help', 'Show this help'])
  return section('Global options', rows)
}

function operationHelp(spec: CommandSpec): string {
  const args: Row[] = spec.arguments.map((a) => [`<${a.name}>${a.repeatable ? '...' : ''}`, a.description])
  const rows: Row[] = spec.options
    .filter((o) => !o.global)
    .map((o) => ['--' + o.name + (o.value ? ' ' + o.value : ''), o.description])
  return [
    spec.summary,
    '',
    'Usage:',
    '  ' + shortUsage(spec),
    ...section('Arguments', args),
    ...section('Options', rows),
    ...globalHelp(
      new Set(Object.keys(globals).filter((key) => !spec.options.some((o) => o.name === key && o.global))), spec,
    ),
    ...(spec.command === 'completion'
      ? ['', 'Load the output in your shell. For Bash: source <(postie completion bash)']
      : []),
    '',
    'Examples:',
    ...spec.examples.map((sample) => '  ' + sample),
  ].join('\n')
}

export function formatHelp(topic: string, commands: readonly CommandSpec[], version: string): string {
  const exact = commands.find((spec) => spec.command === topic)
  if (exact) return operationHelp(exact)
  const prefix = topic ? topic + ' ' : ''
  const path = ('postie ' + topic).trimEnd()
  const children = new Map<string, string>()
  for (const spec of commands) {
    const child = spec.command.slice(prefix.length).split(' ')[0]
    const description = groups[prefix + child] ?? spec.summary.split('. ')[0]
    children.set(child, description.replace(/\.$/, ''))
  }
  return [
    topic ? groups[topic] : `postie v${version} — Mail and Dispatch`,
    '',
    'Usage:',
    `  ${path} <command> [options]`,
    ...section('Commands', [...children]),
    ...globalHelp(new Set()),
    '',
    `Run "${path} <command> --help" for more information, or "${path} --help --all" to see every command.`,
  ].join('\n')
}

type Node = { children: Map<string, Node>; spec?: CommandSpec }

/** Every command under `topic` as an indented tree, with arguments and a one-line summary. */
export function formatTree(topic: string, commands: readonly CommandSpec[]): string {
  const prefix = topic ? topic + ' ' : ''
  const root: Node = { children: new Map() }
  for (const spec of commands) {
    let node = root
    for (const word of spec.command.slice(prefix.length).split(' ')) {
      if (!node.children.has(word)) node.children.set(word, { children: new Map() })
      node = node.children.get(word)!
    }
    node.spec = spec
  }
  const rows: Array<[string, string]> = []
  const walk = (node: Node, indent: string, words: string[]) => {
    const entries = [...node.children]
    entries.forEach(([word, child], index) => {
      const last = index === entries.length - 1
      const path = [...words, word]
      const args = child.spec?.arguments.map((a) => `<${a.name}${a.repeatable ? '...' : ''}>`).join(' ') ?? ''
      const summary = child.spec ? child.spec.summary.split('. ')[0] : (groups[prefix + path.join(' ')] ?? '')
      rows.push([indent + (last ? '└── ' : '├── ') + [word, args].filter(Boolean).join(' '), summary.replace(/\.$/, '')])
      walk(child, indent + (last ? '    ' : '│   '), path)
    })
  }
  walk(root, '', [])
  const width = Math.min(56, Math.max(...rows.map(([label]) => label.length)))
  return [
    ('postie ' + topic).trimEnd(),
    ...rows.map(([label, summary]) => (summary ? label.padEnd(width) + '  ' + summary : label).trimEnd()),
  ].join('\n')
}
