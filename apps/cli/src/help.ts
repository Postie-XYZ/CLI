import { type CommandSpec, globals, globalValues, shortUsage } from './definition.ts'

const groups: Record<string, string> = {
  auth: 'Manage sign-in and saved profiles.',
  workspaces: 'Find available workspaces.',
  mailboxes: 'Find readable mailboxes.',
  messages: 'Find, read and manage messages.',
  'messages attachment': 'Download message attachments.',
  labels: 'Browse mailbox labels.',
  signatures: 'Browse mailbox signatures.',
  recipients: 'Find recipient addresses.',
  outbox: 'Review pending and failed sends.',
  actions: 'Apply or undo mail actions.',
  drafts: 'Manage drafts and attachments.',
  'drafts attachments': 'Manage attachments on a draft.',
  compose: 'Preview outgoing mail rules.',
  sends: 'Check or cancel a send.',
  dispatch: 'Manage files, folders and sharing in Dispatch.',
  'dispatch uploads': 'Manage unfinished uploads.',
  'dispatch share': 'Manage share links.',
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
    `Run "${path} <command> --help" for more information.`,
  ].join('\n')
}
