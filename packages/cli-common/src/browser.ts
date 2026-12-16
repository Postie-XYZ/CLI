import { spawn } from 'node:child_process'

type Env = Record<string, string | undefined>

/**
 * Whether this machine can show a browser. Linux and other Unix systems need a
 * display, and SSH sessions open nothing locally. macOS and Windows always can.
 */
export function canOpenBrowser(env: Env = process.env, platform: NodeJS.Platform = process.platform): boolean {
  if (env.SSH_CONNECTION || env.SSH_TTY) return false
  if (platform === 'darwin' || platform === 'win32') return true
  return Boolean(env.DISPLAY || env.WAYLAND_DISPLAY)
}

function browserCommand(url: string, platform: NodeJS.Platform): [string, string[]] {
  if (platform === 'darwin') return ['open', [url]]
  if (platform === 'win32') return ['cmd', ['/c', 'start', '', url]]
  return ['xdg-open', [url]]
}

/**
 * Best-effort browser open. The URL is always printed first, so any failure
 * (no display, opener not installed) is ignored instead of crashing the CLI.
 */
export function tryOpenBrowser(
  url: string,
  options: { env?: Env; platform?: NodeJS.Platform; command?: [string, string[]] } = {},
): void {
  const platform = options.platform ?? process.platform
  if (!canOpenBrowser(options.env ?? process.env, platform)) return
  const [cmd, args] = options.command ?? browserCommand(url, platform)
  try {
    const child = spawn(cmd, args, { stdio: 'ignore', detached: true })
    // A missing opener reports ENOENT as an 'error' event, not a throw.
    child.on('error', () => {})
    child.unref()
  } catch {
    // Best-effort.
  }
}
