// Parsed command-line words and flags, with small helpers for reading them.
import { invalidInput } from '@postie-internal/cli-common/errors'

export interface ParsedArgs {
  positionals: string[]
  flags: Map<string, string[]>
  booleans: Set<string>
}

export function flagOne(parsed: ParsedArgs, name: string): string | undefined {
  const values = parsed.flags.get(name)
  return values?.length ? values[values.length - 1] : undefined
}

export function flagAll(parsed: ParsedArgs, name: string): string[] {
  return parsed.flags.get(name) ?? []
}

export function flagInt(parsed: ParsedArgs, name: string): number | undefined {
  const raw = flagOne(parsed, name)
  if (raw === undefined) return undefined
  const num = Number(raw)
  if (!Number.isInteger(num)) throw invalidInput(`--${name} must be an integer (got "${raw}").`)
  return num
}

export function requireFlag(parsed: ParsedArgs, name: string): string {
  const value = flagOne(parsed, name)
  if (!value) throw invalidInput(`Missing required flag --${name}.`)
  return value
}

export function requirePositional(args: readonly string[], index: number, label: string): string {
  const value = args[index]
  if (!value) throw invalidInput(`Missing required argument <${label}>.`)
  return value
}
