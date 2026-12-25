# Postie CLI

Use `postie` in your terminal to read and send Mail, manage your contacts and calendars, and work with Dispatch files. You can preview a send, upload or share link before committing to it.

[Get started](#get-started) · [Mail](#mail) · [Dispatch](#dispatch-files) · [Troubleshooting](#troubleshooting) · [Help](#help) · [Profiles](#authentication-and-profiles) · [Scripts and agents](#scripts-and-agents) · [Command reference](#command-reference)

## Get started

1. **Install.** Requires Node.js 22 or newer.

   ```bash
   npm install -g postie-cli
   postie --version
   ```

   Other options: run one-off commands with `npx postie-cli --help`, install with `pnpm add -g postie-cli` or `bun add -g postie-cli`, or pin it in a project with `npm install --save-dev postie-cli`.

2. **Sign in.** Run `postie auth login` and follow the browser instructions. This connects to production (`https://api.gopostie.xyz`). For a custom or local server, see [Sign in and switch profiles](#sign-in-and-switch-profiles).

3. **Check access.** Run `postie doctor`. Follow the suggested command if a check fails. If you belong to several workspaces, run `postie workspaces list` and pass `--workspace WORKSPACE_ID` to select one.

4. **Read a message.** Replace `me@example.com` with an address from the first command and `MESSAGE_ID` with an ID from the second.

   ```bash
   postie mail mailboxes list
   postie mail messages list --mailbox me@example.com --limit 5
   postie mail messages get MESSAGE_ID
   ```

5. **Find your files.** Run `postie dispatch spaces list` to see the spaces you can access. Run `postie dispatch list` for your own files or `postie dispatch list --space SPACE_ID` for a shared space.

Run `postie --help` or `postie --help --all` at any time, even before signing in.

## Mail

### Find a message

Search for an invoice, narrow the results to the fields you need and open a message by ID.

```bash
postie mail messages list --mailbox me@example.com --q invoice --fields id,subject,from
postie mail messages get MESSAGE_ID
```

To see recent mail, add `--since today`, `--since yesterday` or `--since 2026-12-01` (dates use your local time zone). Because `--since` follows pages until it reaches older mail, it cannot be combined with `--cursor` or `--resume`. Add `--max-items` to cap the total.

```bash
postie mail messages list --mailbox me@example.com --since today
```

To list one label's mail, add `--label-id LABEL_ID` (find IDs with `postie mail labels list --mailbox me@example.com`). A label includes its sublabels unless you add `--label-scope direct`.

`mail messages get` prints the plain text body. `mail messages batch-get` summarises each message. Use `--json` for full records.

### Save a draft

This creates a draft in your mailbox so you can review it in Mail or find it again with the CLI.

```bash
postie mail drafts save --mailbox me@example.com --to team@example.com --subject Update --body "The report is ready."
postie mail drafts list --mailbox me@example.com
postie mail drafts get DRAFT_ID
```

### Preview and send a message

Use an address you can send from. `--dry-run` checks the sender and recipients without sending anything.

```bash
postie mail send --dry-run --mailbox me@example.com --from me@example.com --to team@example.com --subject Update --body "The report is ready."
```

Review any blocked or unknown checks in the [preview](#diagnostics-and-previews). To send, replace `--dry-run` with `--yes`. Add `--attach ./report.pdf` (repeatable) to attach files, or `--signature ID` from `postie mail signatures list --mailbox me@example.com`.

### Format a message

These options work with `mail send` and `mail drafts save`.

| What you want | Option |
| --- | --- |
| Plain text and automatically formatted HTML | `--body "Your message"`. Escapes HTML and turns line breaks into HTML. |
| A multiline message | `--body-file message.txt` or `--body-file -` for stdin. Preserves text as-is; inline `--body` converts literal `\n` and `\r\n` to line breaks. |
| Plain text only | Add `--plain`. |
| Your own HTML | `--body-html` or `--body-html-file` with a path or `-`. |

### Manage contacts

Each mailbox has its own saved contacts, listed by name.

```bash
postie mail contacts list --mailbox me@example.com
postie mail contacts get CONTACT_ID --mailbox me@example.com
postie mail contacts save --mailbox me@example.com --first-name Ann --last-name Lee --email "ann@example.com (work)"
postie mail contacts save --mailbox me@example.com --id CONTACT_ID --company Acme
postie mail contacts delete CONTACT_ID --mailbox me@example.com --yes
```

- **Change a contact:** add `--id CONTACT_ID` to `save`. Only the details you include change; pass an empty value such as `--company ""` to clear a field. In a shared mailbox, you need edit access.
- **Multiple addresses, numbers, tags or details:** repeat `--email`, `--phone`, `--tag` or `--custom-field` as needed. The first email address is the default. When changing a contact, any list you pass replaces the whole saved list.
- **Delete a contact:** add `--yes` to confirm. Deleting cannot be undone. In a shared mailbox, only a manager can delete contacts.

### Manage your calendar

Calendars belong to you rather than to a mailbox, so these commands do not take `--mailbox`. They cover your own calendars and those shared with you or your groups.

```bash
postie mail calendars list
postie mail calendars events list
postie mail calendars events list --from 2026-12-01 --to 2026-12-31 --calendar CALENDAR_ID
postie mail calendars events get EVENT_ID
```

- **Pick a date range:** by default you see the next seven days. To choose other dates, pass `--from` and `--to` with `today`, `tomorrow`, `yesterday` or a date such as `2026-12-01` (both days are included, up to 100 days in all).
- **Times:** each event is shown in its own time zone.
- **Access:** sign in with `postie auth login` or use a personal API key with Calendar permissions. Workspace keys cannot use calendars.

Add, change or delete an event:

```bash
postie mail calendars events save --calendar CALENDAR_ID --title Lunch --start 2026-12-01T12:30 --end 2026-12-01T13:30
postie mail calendars events save --calendar CALENDAR_ID --title Holiday --start 2026-12-24 --end 2026-12-28
postie mail calendars events save --id EVENT_ID --start 2026-12-01T13:00
postie mail calendars events delete EVENT_ID --yes
```

- **All-day events:** leave the time off `--start` and `--end`, where `--end` is the last day of the event.
- **Time zone:** new timed events use your computer's time zone by default. To pick another, pass `--time-zone` (for example `--time-zone Europe/London`). If your computer or server is set to UTC (Coordinated Universal Time), you must pass `--time-zone` for new timed events.
- **Change an event:** add `--id EVENT_ID` to `save`. Only the details you include change, and moving only `--start` keeps the event's length.
- **Invite guests:** repeat `--guest` (for example `--guest ann@example.com`). Postie emails guests ten seconds after you save or delete an event, so saving an event with guests needs `--yes`, and deleting any event needs `--yes`. When changing an event, `--guest` replaces the whole guest list.
- **View-only calendars:** check the **Can edit** column in `mail calendars list` to see which calendars you can change. Some shared calendars also do not allow inviting guests (shown in `mail calendars list --json`).
- **Invitations from other people:** you cannot edit them. Deleting an invitation declines it (answers No).

#### Repeating events

To make an event repeat, add `--repeat` with `daily`, `weekly`, `monthly` or `yearly`. Use `--repeat none` to stop it repeating. For other patterns, such as every Monday and Wednesday, see `--repeat` in `postie mail calendars events save --help`.

A repeating event appears in the list once for each date. To open one date, pass its original start time with `--original-start`. To change or delete a repeating event, also choose which dates to affect with `--scope`:

```bash
postie mail calendars events get EVENT_ID --original-start 2026-12-07T09:30
postie mail calendars events save --id EVENT_ID --original-start 2026-12-07T09:30 --scope this --title "Short call"
postie mail calendars events delete EVENT_ID --original-start 2026-12-07T09:30 --scope this --yes
```

| Choice (`--scope`) | What changes |
| --- | --- |
| `this` | Only that date |
| `following` | That date and later ones |
| `all` | Every date (`--original-start` is optional) |

## Dispatch files

Use a personal sign-in or personal API key with Dispatch permissions. Workspace keys cannot access Dispatch. You can use Dispatch without Mail permissions.

### Find and download a file

```bash
postie dispatch list --q report --limit 25
postie dispatch list --folder /Reports
postie dispatch info /Reports/report.pdf
postie dispatch download /Reports/report.pdf --out ./report.pdf
```

### Preview an upload or share link

```bash
postie dispatch upload ./report.pdf --folder /Reports --dry-run
postie dispatch share-links create /Reports/report.pdf --access email --to team@example.com --days 7 --dry-run
```

Remove `--dry-run` when you are ready to upload or create the link. Uploading a file with the same name replaces it and keeps the previous version. **Save the share link when it appears** — Postie shows it once.

For password access, preview with `--access password`. To create the link, pass the password on standard input:

```bash
printf '%s\n' "$PASSWORD" | postie dispatch share-links create /Reports/report.pdf --access password --days 7 --password-stdin
```

### Permissions and paths

| Permission | Commands under `postie dispatch` |
| --- | --- |
| Read files | `spaces list`, `list`, `resolve`, `info`, `view`, `download` |
| Add files | `upload`, `create-folder`, `abort-upload` |
| Remove files | `trash`, `restore` |
| Share files | `share-links list`, `share-links create`, `share-links revoke` |

- **Path arguments** work with `dispatch info`, `view`, `download` and `share-links create`. Pass `--space ID` with an absolute path for another space. Path lookup requires `dispatch:read`; `trash` and `restore` require item IDs.
- **Resolve a path** with `postie dispatch resolve /Reports/report.pdf` to get its item ID and kind. Use an item ID if you have access only through a folder grant.
- **Folders** accept an ID or a path from the top of the space (`--folder /Transfer/2026`, case-insensitive). Search results (`list --q`) include each item's folder path.
- **`info`** shows a file or folder's location, size, type, SHA-256 checksum, versions and dates.
- **Paging** works for folder listings, searches, Trash and shared items. See [Paging, fields and streaming](#paging-fields-and-streaming).

### Transfers and file changes

- **Checksums:** `upload` computes and stores each file's SHA-256 checksum. `upload`, `info` and `list --json` show it so you can verify downloads with `sha256sum`. Files uploaded from the web app have no checksum.
- **Direct storage transfers:** Uploads and downloads use short-lived signed storage URLs that never carry your Postie credential and refuse redirects.
- **Uploads** cancel automatically on failure or Ctrl+C so reserved space is freed.
- **Downloads** never leave partial files on failure and refuse to overwrite an existing file without `--force`. Without `--out`, the file is saved in the current directory under its own name; `--out -` writes to stdout.
- **Trash and restore** accept multiple item IDs, exit `0`, and report any failed items in `data.failed`.
- **Share links** follow the workspace's sharing policy.

## Troubleshooting

Start with `postie doctor`. It checks your profile, sign-in, server connection and access to Mail and Dispatch. A warning about a product your key cannot access can be expected.

| Problem | What to do |
| --- | --- |
| Your shell cannot find `postie` | Reinstall with `npm install -g postie-cli` and check that npm's global bin directory is on your `PATH`. |
| You see the wrong account or server | Run `postie auth list`. Try `postie doctor --profile NAME` and check [Credential precedence](#credential-precedence). |
| Sign-in expired or key rejected | Run `postie auth list --check`. Sign in again for an expired session or replace the rejected key. |
| A mailbox address fails | Run `postie mail mailboxes list` in the right workspace, or pass the mailbox ID directly. |
| A file path fails | Check `postie dispatch spaces list` and pass `--space SPACE_ID`, or use an item ID for a folder shared directly with you. |
| A list looks incomplete | Follow the next command shown in the terminal or see [Continuing a list](#continuing-a-list). |
| A send has no receipt | Check `postie mail deliveries get OPERATION_ID` with the same profile and workspace before retrying. A missing status does not prove the send failed. |

## Help

Run `postie` for top-level commands, or `postie --help --all` for the full command tree. `--help --all` also works on any group, such as `postie mail --help --all`. Add `-h` or `--help` to any command for its arguments, options and examples without signing in.

Add `--json` to any command's help (for example `postie dispatch upload --help --json`) for machine-readable options, conflicts, permissions and effects. Use `postie mail capabilities` to check your Mail permissions, and `postie schema` to list API operations and their CLI names.

Misspelled commands and flags suggest corrections without running them. Unrelated, conflicting or duplicate single-value flags fail before execution. Use `--subject=--example` for values starting with `--`, or `--` before positional filenames starting with `-`.

### Shell completion

Generate and load a completion script for your shell:

```sh
# Bash
source <(postie completion bash)
# Zsh (with compinit loaded)
source <(postie completion zsh)
# Fish
postie completion fish | source
```

```powershell
postie completion powershell | Out-String | Invoke-Expression
```

Completion uses local command definitions, never queries your account and does not modify your shell startup files.

## Authentication and profiles

| Mode | Best for | Access scope | Setup |
| --- | --- | --- | --- |
| **API key** | Scripts, CI, servers and scoped agents | One workspace, chosen mailboxes and permissions (Mail `Read` / `Write` / `Send`; Contacts `Read` / `Write`; Calendar `Read` / `Write` on personal keys; Dispatch `Read` / `Add` / `Remove` / `Share files`) | `POSTIE_API_TOKEN` or `postie auth import --token-stdin` |
| **Interactive sign-in** | Your laptop or terminal | Your account across all workspaces, using your normal sign-in method | `postie auth login` |

### Credential precedence

Postie uses the first available credential in this order:

1. Explicit `--profile <name>` flag
2. `POSTIE_API_TOKEN` (or `POSTIE_TOKEN`) environment variable
3. Active profile in `~/.config/postie/profiles.json` (`0600`)

### Which server

Each saved profile remembers the server it signed in to. To use another server, add `--profile work` to one command, or run `postie auth use work` to switch the active profile.

- `--api-url` or `POSTIE_API_URL` sets the server for `auth login` or `auth import` (defaults to `https://api.gopostie.xyz`).
- A saved profile refuses a different `--api-url` or `POSTIE_API_URL` so credentials are never sent to the wrong server.
- A one-off key in `POSTIE_API_TOKEN` uses `--api-url`, `POSTIE_API_URL`, or production by default.

### Sign in and switch profiles

`postie auth login` opens Postie's account chooser in your browser so you can pick an account or sign in to another one before confirming the device code. For a custom or local server, replace `CLIENT_ID` with your WorkOS client ID.

| Server | Command |
| --- | --- |
| Production | `postie auth login` |
| Custom server | `postie auth login --api-url https://api.example.com --client-id CLIENT_ID --profile custom` |
| Local | `postie auth login --api-url http://api.localhost:3000 --client-id CLIENT_ID --profile local` |

Use `postie auth status` to check the active account, `postie auth use default --workspace WORKSPACE_ID` to set a profile's default workspace, and `postie auth logout` to sign out. Signing out of the active profile makes another saved profile active, and Postie says which.

#### Several accounts

Each account lives in its own named profile. When you sign in as a new account without `--profile`, Postie asks for a profile name and suggests one from the email domain (`conor@gopostie.xyz` → `gopostie`).

| Situation | What happens |
| --- | --- |
| You sign in again as an account that is already saved | Its profile is refreshed in place and becomes active. |
| You sign in as a new account without `--profile` | Postie asks for a name, suggesting one from the email domain (`conor@gopostie.xyz` → `gopostie`), and makes it active. From a script, the first sign-in uses the suggested name; additional accounts require `--profile`. |
| You sign in with `--profile NAME` | The sign-in is saved as `NAME`. The active profile stays the same unless none is active yet. |
| `--profile NAME` already holds a different account | Postie asks before replacing it. From a script, add `--replace`. The replaced session is signed out on the server. |

`--profile NAME` on any other command uses that profile for that one command only. To change the active profile, run `postie auth use NAME`. Run `postie auth list` to see your profiles, and `postie auth rename OLD NEW` to rename one.

`postie auth import` follows the same rules: it never overwrites a saved profile without `--replace`, and it does not change the active profile unless none is active yet.

Sign-in prints a link and code, then opens your browser. Over SSH or on a headless machine, open the link on another device and enter the code. Pass `--no-browser` to skip opening a browser.

Session tokens are stored in `~/.config/postie/profiles.json` (`0600`) and refreshed automatically via WorkOS. Parallel commands share one renewal so they do not sign each other out. Interactive login is disabled when `POSTIE_MODE=agent` is set.

## Diagnostics and previews

Run `postie doctor` (with optional `--profile NAME` or `--workspace ID`) to check your CLI version, local config, server health, sign-in, workspace, Mail capabilities and Dispatch access. It never downloads message bodies or file contents.

`postie doctor --json` returns `data.checks` even on failure, with a stable name, status, reason and next command for each check. Private paths, identities and raw server errors are redacted.

### Preview before making a change

`mail send`, `dispatch upload` and `dispatch share-links create` support `--dry-run`. It takes no value, overrides `--yes`, and never creates a draft, sends mail, reserves an upload or publishes a link. Password previews leave stdin untouched.

| Preview | Checked | Not checked until execution |
| --- | --- | --- |
| Send | Mailbox and sender access, recipient syntax, subject, delivery mode, local attachment sizes and outgoing-rules preview (when write access is present). | Final delivery, body rules and server acceptance. |
| Upload | Local file readability and size, destination and likely create vs replace. | Final quota and server availability. |
| Share | Item, audience, sharing permission and expiry limit. | Password and access-specific policy. |

Preview results include intended recipients and subject, so treat them as private. In JSON, inspect `data.checked`, `data.blocked` and `data.unknown`. A blocked preview exits nonzero; exit `0` means the preview completed, even if some checks remain unknown.

## Scripts and agents

### Use an API key

For a one-off key, pass it through environment variables:

```bash
export POSTIE_API_TOKEN="$POSTIE_KEY"              # POSTIE_TOKEN also accepted
export POSTIE_API_URL="https://api.gopostie.xyz"   # optional; defaults to production
export POSTIE_MODE="agent"                         # forces JSON envelope output
```

Or import it into a named profile (`~/.config/postie/profiles.json`, mode `0600` — tokens are read from stdin and never printed):

```bash
printf '%s\n' "$POSTIE_KEY" | postie auth import --token-stdin --profile work
postie auth status --profile work
```

`postie auth list --check` verifies each saved profile against its server (`ok`, `expired` or `rejected`). Plain `auth list` makes no network requests.

### Read JSON output

Pass `--json` for structured output. Postie also outputs JSON automatically when `POSTIE_MODE=agent` is set or stdout is piped.

In interactive mode, errors print `Error: <message>`, a suggested next step when available, and a request ID. Scripts should check `error.code` in the JSON envelope and the exit code below.

- **Success envelope (stdout):**
  ```json
  { "schemaVersion": "1", "ok": true, "data": {}, "page": { "nextCursor": null }, "requestId": "req_..." }
  ```
- **Error envelope (stdout):**
  ```json
  { "schemaVersion": "1", "ok": false, "error": { "code": "forbidden", "message": "...", "retryable": false }, "requestId": "req_..." }
  ```

### Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Success |
| `1` | Unexpected local failure |
| `2` | Invalid input or missing `--yes` / `--confirm` confirmation |
| `3` | Unauthenticated (`401`) |
| `4` | Forbidden (`403`) |
| `5` | Not found (`404`) |
| `6` | Conflict (`409`) |
| `7` | Rate limited (`429`) |
| `8` | Maintenance, unavailable, timeout or refused redirect (`503` / network) |

### Retries and send confirmations

- Requests refuse redirects so `Authorization: Bearer` headers are never forwarded to another host.
- Only idempotent `GET` requests are retried (up to twice on `429` or `503`). `POST` requests are never auto-retried.
- `postie mail send` requires `--yes`. For unattended sends, pass a unique `--operation-id` so you can check the outcome if the process exits unexpectedly.
- If a send loses its receipt, the error sets `error.outcome: "unknown"`, `retryable: false`, and returns `error.operationId`. Check `postie mail deliveries get <operationId>` with the same profile and workspace before resending.
- `postie mail messages delete-forever` requires both `--confirm` and `--yes`.

### Paging, fields and streaming

```bash
postie mail messages list --mailbox me@example.com --q invoice --fields id,subject,from --all --max-items 50
postie dispatch list --folder /Reports --fields id,name,sizeBytes --all
postie workspaces list --fields id,name
postie mail mailboxes list --fields id,address,addresses --jsonl
```

- `--fields` selects top-level fields in the order given (see `--help --json` for `selectableFields`).
- `--mailbox` accepts a mailbox ID, primary address or active alias. Address lookup needs `mail:read`, or `contacts:read` for contacts.
- Messages, contacts, workspaces and Dispatch lists return one page by default. Use `--limit` for page size, `--all` to follow pages and `--max-items N` to cap the total.
- Collected output stops above 10,000 items or 16 MiB of JSON. For larger exports, use `--jsonl --all`.

#### Continuing a list

Keep the same profile, filters and page size. Copy the next command from terminal output or read the JSON `page` object:

| Result | Next step |
| --- | --- |
| `nextCursor` is set | Pass it to `--cursor` with the same `--limit`. |
| `resume` is set | The cap fell mid-page. Pass it to `--resume` to continue after the last emitted ID. |
| `nextCursor` is `null` | The list is complete. |

Treat a resume token as private and pass it only to `--resume` (never to `--cursor`).

#### Streaming to a pipe

`--jsonl` writes one compact JSON object per item with no envelope or cursor (conflicts with `--json`). Use `set -o pipefail` in Bash pipelines: if a later page fails, the error goes to stderr and the command exits nonzero.

## Command reference

Run `postie --help --all` for the complete command tree with arguments and summaries, or `<group> --help --all` (such as `postie mail --help --all` or `postie dispatch --help --all`) for one group. Add `--help` to any command for full options and examples.

Global flags: `--json`, `--profile <name>`, `--api-url <url>`, `--workspace <id>`, `--timeout <ms>`, `-V`/`--version`, `-h`/`--help`.

See the [changelog](CHANGELOG.md) for version history and [DEVELOPMENT.md](https://github.com/Postie-XYZ/CLI/blob/main/DEVELOPMENT.md) for local development setup.
