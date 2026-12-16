import type { CommandSpec } from './definition.ts'

// Shells pass completed words only. Never parse shell code or open a profile.
export function candidates(words: string[], commands: readonly CommandSpec[]): string[] {
  let path = ''
  let index = 0
  const seen = new Set<string>()
  let pending: CommandSpec['options'][number] | undefined
  let literal = false
  for (const word of words) {
    if (pending) {
      pending = undefined
      continue
    }
    if (!literal && word === '--') {
      literal = true
      continue
    }
    if (!literal && word.startsWith('-')) {
      const name = word.replace(/^--?/, '').split('=')[0]
      const flag = commands.flatMap((s) => s.options).find((o) => o.name === name || o.aliases.includes(name))
      if (flag) {
        seen.add(flag.name)
        if (flag.value && !word.includes('=')) pending = flag
      }
      continue
    }
    if (commands.some((s) => s.command === path)) {
      index++
      continue
    }
    path = (path + ' ' + word).trim()
  }
  if (pending) return pending.choices
  const spec = commands.find((s) => s.command === path)
  if (!spec) {
    const prefix = path ? path + ' ' : ''
    return [
      ...new Set(
        commands
          .filter((s) => s.command.startsWith(prefix))
          .map((s) => s.command.slice(prefix.length).split(' ')[0]),
      ),
    ]
  }
  const arg = spec.arguments[index]
  if (literal) return arg?.choices ?? []
  const flags = spec.options.filter(
    (o) =>
      (o.repeatable || !seen.has(o.name)) &&
      !spec.conflicts.some((pair) => pair.includes(o.name) && pair.some((key) => key !== o.name && seen.has(key))),
  )
  return [...(arg?.choices ?? []), ...flags.map((o) => '--' + o.name)]
}

const scripts: Record<string, string> = {
  bash: `_postie_complete() {
  local candidate
  COMPREPLY=()
  while IFS= read -r candidate; do
    [[ -n $candidate && $candidate == "\${COMP_WORDS[COMP_CWORD]}"* ]] && COMPREPLY+=("$candidate")
  done < <(command postie __complete "\${COMP_WORDS[@]:1:COMP_CWORD-1}")
  return 0
}
complete -o default -F _postie_complete postie`,
  zsh: `_postie_complete() {
  local -a replies
  replies=("\${(@f)$(command postie __complete "\${words[@]:1:$((CURRENT-2))}")}")
  compadd -Q -- "\${replies[@]}" || _files
}
compdef _postie_complete postie`,
  fish: `function __postie_complete
  set -l parts (commandline -opc)
  command postie __complete $parts[2..-1]
end
complete -c postie -a '(__postie_complete)'`,
  powershell: `Register-ArgumentCompleter -Native -CommandName postie -ScriptBlock {
  param($wordToComplete, $commandAst, $cursorPosition)
  $parts = @($commandAst.CommandElements | Select-Object -Skip 1 |
    Where-Object { $_.Extent.EndOffset -lt $cursorPosition } |
    ForEach-Object { $_.Extent.Text })
  postie __complete @parts | Where-Object { $_ -and $_.StartsWith($wordToComplete) }
}`,
}

export function completion(shell: string): string {
  return scripts[shell] + '\n'
}
