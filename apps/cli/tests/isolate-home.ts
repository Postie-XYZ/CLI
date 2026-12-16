// Tests must never read or write the real ~/.config/postie/profiles.json.
// Point HOME (and so the default profiles path) at an empty temp folder.
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.HOME = mkdtempSync(join(tmpdir(), 'postie-cli-test-home-'))
delete process.env.XDG_CONFIG_HOME
delete process.env.POSTIE_CONFIG_PATH
