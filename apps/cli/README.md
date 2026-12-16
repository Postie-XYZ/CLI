# Postie CLI

Use `postie` in your terminal to find messages, prepare mail and work with Dispatch files. You can preview a send, upload or share link before you commit to it.

[Get started](#get-started) · [Mail](#mail) · [Dispatch](#dispatch-files) · [Troubleshooting](#troubleshooting) · [Profiles](#authentication-and-profiles) · [Scripts and agents](#scripts-and-agents) · [Command reference](#command-reference)

## Get started

1. **Install.** Requires Node.js 22 or newer.

   ```bash
   npm install -g postie-cli
   postie --version
   ```

   Other options: run one-off commands with `npx postie-cli --help`, install with `pnpm add -g postie-cli` or `bun add -g postie-cli`, or pin it in a project with `npm install --save-dev postie-cli`.

2. **Sign in.** Run `postie auth login` and follow the browser instructions. This connects to production (`https://api.gopostie.xyz`). For a custom or local server, see [Sign in and switch profiles](#sign-in-and-switch-profiles).

3. **Check access.** Run `postie doctor`. Follow the suggested command if a check fails. If you belong to several workspaces, run `postie workspaces list` and add `--workspace WORKSPACE_ID` to select one.

4. **Read a message.** Replace `me@example.com` with an address from the first command. Copy a message ID from the second command in place of `MESSAGE_ID`.

   ```bash
   postie mail mailboxes list
   postie mail messages list --mailbox me@example.com --limit 5
   postie mail messages get MESSAGE_ID
   ```

5. **Find your files.** Run `postie dispatch spaces list` to see the spaces you can access. Run `postie dispatch list` for your own files or `postie dispatch list --space SPACE_ID` for a shared space.

Replace example addresses, IDs and paths with your own values. Run `postie --help` at any time, even before signing in.

## Mail

### Find a message

Search for an invoice, narrow the results to the details you need and open a message by ID.

```bash
postie mail messages list --mailbox me@example.com --q invoice --fields id,subject,from
postie mail messages get MESSAGE_ID
```

Lists in the terminal show copyable IDs and use stacked fields when a table would be too wide. A dash in the unread column means Postie has no read status for you. Where another page exists, the next command includes the cursor and current filters. Review search text before copying that command into shared logs.

To see recent mail, add `--since today`, `--since yesterday` or `--since 2026-12-01`. Dates use your computer's time zone. The CLI follows pages until it reaches older mail, so it cannot be combined with `--cursor` or `--resume`. Add `--max-items` to cap the total.

```bash
postie mail messages list --mailbox me@example.com --since today
```

To list one label's mail, add `--label-id LABEL_ID`; `postie mail labels list --mailbox me@example.com` shows the IDs. A label includes its sublabels' mail unless you add `--label-scope direct`.

`mail messages get` shows the plain text body. `mail messages batch-get` summarises each result without dumping original mail or attachment bytes. Use `--json` for complete records. Schema output stays JSON.

### Save a draft

This creates a draft in your mailbox. You can review it in Mail or find it again with the CLI.

```bash
postie mail drafts save --mailbox me@example.com --to team@example.com --subject Update --body "The report is ready."
postie mail drafts list --mailbox me@example.com
postie mail drafts get DRAFT_ID
```

### Preview and send a message

Use an address you can send from. This example checks the recipients and sender without sending anything.

```bash
postie mail send --dry-run --mailbox me@example.com --from me@example.com --to team@example.com --subject Update --body "The report is ready."
```

Review any blocked or unknown checks in the [preview](#diagnostics-and-previews). To send this message, replace `--dry-run` with `--yes`. To include a file, add `--attach ./report.pdf` before previewing. Repeat `--attach` for more files. Use `postie mail signatures list --mailbox me@example.com` to find a signature for `--signature ID`.

### Format a message

These options work with `mail send` and `mail drafts save`.

| What you want | Option |
| --- | --- |
| Plain text and automatically formatted HTML | `--body "Your message"`. Postie escapes HTML and turns paragraph breaks and line breaks into HTML. |
| A multiline message | `--body-file message.txt` or `--body-file -` for standard input. Files and standard input preserve the text exactly. Inline `--body` converts literal `\n` and `\r\n` to line breaks. |
| Plain text only | Add `--plain`. |
| Your own HTML | `--body-html` or `--body-html-file` with a path or `-`. |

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

Remove `--dry-run` only when you're ready to upload or create a link. A same-name upload replaces the file and keeps the previous version. **Save the link when it appears.** Postie shows it once.

For password access, preview with `--access password`. To create the link, supply the password through standard input from a secure source. This command creates a real link using the value of `PASSWORD`.

```bash
printf '%s\n' "$PASSWORD" | postie dispatch share-links create /Reports/report.pdf --access password --days 7 --password-stdin
```

### Permissions and paths

| Permission | Commands under `postie dispatch` |
| --- | --- |
| Read files | `spaces`, `list`, `resolve`, `info`, `view`, `download` |
| Add files | `upload`, `create-folder`, `abort-upload` |
| Remove files | `trash`, `restore` |
| Share files | `share-links list`, `share-links create`, `share-links revoke` |

- **Pages** work for folder listings, searches, Trash, and shared items ([Dispatch paging](../../docs/api/README.md#dispatch-endpoints)). Use `--limit 1` through `--limit 100`, then repeat with `--cursor TOKEN` until `page.nextCursor` is `null`. Without paging options, the server returns a capped single response.
- **Path arguments** work with `dispatch info`, `view`, `download` and `share-links create`. Use `--space ID` with an absolute path for another space. Lookup needs `dispatch:read`. View and download require a file. Share links can target files or folders. Trash and restore require IDs.
- **Resolve a path** with `postie dispatch resolve /Reports/report.pdf` to get the item ID and kind even beyond the first page. Use an ID if you have access only through a folder grant.
- **Folders** can be given by ID or as a path from the top of the space: `--folder /Transfer/2026`. Names match ignoring case.
- **Search results** (`list --q`) show each item's folder path.
- **`info`** shows one file or folder: where it is, size, type, SHA-256 checksum, earlier versions and dates. Someone who sees a file only through a shared folder sees the path from that folder down.

### Transfers and file changes

- **Checksums:** `upload` calculates the file's SHA-256 before sending it and stores it with the file. The upload result, `info`, and `list --json` show it so you can verify downloads with `sha256sum`. Files uploaded from the web app have no checksum.
- **Uploads and downloads go straight to storage** through short-lived signed links. Those requests never carry your credential and refuse redirects.
- **Uploads** send four parts at a time, retry a failed part up to three times and fetch fresh links before old ones expire. If an upload fails or you press Ctrl+C, it is cancelled so the space it held is freed.
- **Downloads** are written beside the target and renamed only when complete, so a failed download never leaves half a file. An existing file is never replaced without `--force`. Without `--out`, the file is saved in the current folder under its own name. `--out -` writes the file to stdout.
- **Trash and restore** take any number of IDs (sent 200 at a time). They exit `0` and list in `data.failed` any item that could not be changed.
- **Share links** follow the workspace's sharing policy.

## Troubleshooting

Start with `postie doctor`. It checks your profile, sign-in, server connection and access to Mail and Dispatch. A warning about a product your key cannot access can be expected.

| Problem | What to do |
| --- | --- |
| Your shell cannot find `postie` | Repeat the build and link steps under [Get started](#get-started). Check that the npm global bin directory is on your shell's search path. |
| You see the wrong account or server | Run `postie auth list`. Try `postie doctor --profile NAME` and check [which credential wins](#credential-precedence). |
| Sign-in expired or a key is rejected | Run `postie auth list --check`. Sign in again for an expired session or replace the rejected key. |
| A mailbox address fails | Run `postie mail mailboxes list` in the right workspace. Use the mailbox ID if you lack permission to look up addresses. |
| A file path fails | Check `postie dispatch spaces list` and specify `--space SPACE_ID`. Use an item ID for a folder shared directly with you. |
| A list looks incomplete | Follow the next command shown in the terminal or see [continuing a list](#continuing-a-list). |
| A send has no receipt | Check `postie mail deliveries get OPERATION_ID` with the same profile and workspace before trying again. A missing status does not prove the send failed. |

## Help

Run `postie` to see top-level commands, or `postie --help --all` to see every command as a tree. `--help --all` also works on a group, such as `postie mail --help --all`. Each group lists its immediate choices, even when it has only one. Try `postie dispatch`, then `postie dispatch share-links`, then `postie dispatch share-links create --help` for arguments, options and examples. Use `-h` or `--help` at any level without signing in. Help never runs the operation.

Run `postie dispatch upload --help --json` to discover arguments, options, choices, aliases, conflicts, examples, permissions and whether the command can change data. A permission describes the API requirement. Use `postie mail capabilities` to check your own Mail access. Local `postie schema` lists API operations and their CLI names without renewing a session. If the saved configuration is unreadable, its server is reported as null.

Misspelled commands and flags can suggest a correction. Postie never executes a suggestion. A flag from another operation, conflicting options and duplicate single-value options fail before the operation runs. Use `--subject=--example` for a value starting with two dashes, or `--` before positional filenames starting with a dash.

### Shell completion

Generate a script for your shell and load it in the current session. Run just the line for your shell.

```sh
# Bash
source <(postie completion bash)
# Zsh with compinit loaded
source <(postie completion zsh)
# Fish
postie completion fish | source
```

```powershell
postie completion powershell | Out-String | Invoke-Expression
```

Try Tab after `postie dispatch sh` or `postie dispatch share-links create item_123 --access `. Completion uses the local command definitions. It never queries your account. Postie leaves startup files alone. The completion command emits raw script text even in a pipe and rejects `--json`.

## Authentication and profiles

Choose how to sign in based on who runs the command.

| Mode | Best for | Access scope | Setup |
| --- | --- | --- | --- |
| **API key** | Scripts, CI, servers, and scoped agents | One workspace, chosen mailboxes, chosen permissions (mail `Read` / `Write` / `Send`; Dispatch `Read` / `Add` / `Remove` / `Share files`) | `POSTIE_API_TOKEN` or `postie auth import --token-stdin` |
| **Interactive sign-in** | Your own laptop/terminal | Signs in as you across all your workspaces with your usual sign-in method. Appears under **Sign-ins** | `postie auth login` |

### Credential precedence

Postie uses the first available credential in this order.

1. Explicit `--profile <name>` flag (uses that saved profile)
2. `POSTIE_API_TOKEN` (or `POSTIE_TOKEN`) environment variable overrides the active profile
3. Active profile in `~/.config/postie/profiles.json` (`0600`)

### Which server

A profile remembers the server it signed in to and always uses it. To use another server, switch profile (`--profile staging` or `postie auth use staging`).

- `--api-url` or `POSTIE_API_URL` sets the server when you run `auth login` or `auth import`. Without either, it's production (`https://api.gopostie.xyz`).
- With a saved profile, a different `--api-url` or `POSTIE_API_URL` is refused, so the profile's sign-in is never sent to another server.
- A one-off key in `POSTIE_API_TOKEN` uses `--api-url` or `POSTIE_API_URL`, or production if neither is set.

### Sign in and switch profiles

Choose the command for your server. For a custom or local server, replace `CLIENT_ID` with your WorkOS client ID.

| Server | Command |
| --- | --- |
| Production | `postie auth login` |
| Custom server | `postie auth login --api-url https://api.example.com --client-id CLIENT_ID --profile custom` |
| Local | `postie auth login --api-url http://api.localhost:3000 --client-id CLIENT_ID --profile local` |

Use `postie auth status` to check the active account. Run `postie auth use default --workspace WORKSPACE_ID` to choose a default workspace for the profile named `default`. Run `postie auth logout` to sign out.

Sign-in prints a link and a code, then opens your browser. Over SSH or on a machine without a screen, open the link on another device and enter the code. `--no-browser` always skips opening it.

Session tokens are stored in `~/.config/postie/profiles.json` (`0600`) and automatically refreshed via WorkOS when they expire. Interactive login is disabled when `POSTIE_MODE=agent` is set.

If WorkOS refuses the renewal, the error gives WorkOS's reason and the exact command to sign in again. Commands running at the same time share one renewal, so parallel commands don't sign each other out.

## Diagnostics and previews

Run `postie doctor` to check the selected profile or environment credential. Add `--profile NAME` or `--workspace ID` to choose a context. The command checks the CLI version, local configuration and file permissions, server health, sign-in, workspace selection, Mail capabilities and Dispatch visibility. It requests at most one Dispatch item per listing and never downloads file contents or messages. It checks up to five workspace pages for an explicit selection. Requests default to five seconds each and are capped at ten seconds.

`postie doctor --json` returns `data.checks` even on diagnostic failure. Each check has a stable name, status, reason and next command. A scoped key can pass with warnings for unavailable products. A failed prerequisite skips dependent checks. The first blocking check determines the nonzero exit status. Output omits private paths, identities and raw server errors.

### Preview before making a change

See the examples for [sending mail](#preview-and-send-a-message) and [uploading or sharing a file](#preview-an-upload-or-share-link).

Only these three commands support `--dry-run`. It takes no value and wins over `--yes`. Sending for real requires removing `--dry-run` and supplying `--yes`. A password preview leaves stdin untouched, even with `--password-stdin`. A real password link requires that option. Normal authentication can renew the selected session.

| Preview | Checked | Still unknown |
| --- | --- | --- |
| Send | Mailbox and sender access, recipient syntax, subject, delivery mode and local attachment sizes. Requires Mail read and send access. With write access, the outgoing-rules preview receives only the mailbox, sender and recipients. | Delivery, body rules, draft contents and final acceptance. An empty banner result cannot confirm rule evaluation. |
| Upload | Local file size and readability, destination and likely creation or replacement. Requires Dispatch read and add access. | Final quota and availability. An ID-only folder with more results may leave the name conflict unknown. |
| Share | Item, audience, sharing permission and expiry limit. Paths also require Dispatch read access. | Password, access-specific policy and final publication. |

A preview never creates a draft, sends mail, reserves an upload or publishes a link. Results include intended recipients and subject, so treat them as private. In JSON, inspect `data.checked`, `data.blocked` and `data.unknown`. A blocked preview exits nonzero. Exit zero means the preview completed, including any unknown checks. Execution checks the target again.

## Scripts and agents

### Use an API key

For a one-off key, supply the token through your secret manager.

```bash
export POSTIE_API_TOKEN="$POSTIE_KEY"              # POSTIE_TOKEN also accepted
export POSTIE_API_URL="https://api.gopostie.xyz"   # optional; defaults to https://api.gopostie.xyz
export POSTIE_MODE="agent"                         # forces JSON envelope output
```

Or save an API key into a named local profile (`~/.config/postie/profiles.json`, mode `0600` — tokens are always read from stdin and never printed or logged):

```bash
printf '%s\n' "$POSTIE_KEY" | postie auth import --token-stdin --profile work
postie auth status --profile work
```

`postie auth list --check` tries each saved profile against its own server and shows `ok`, `expired` (sign in again) or `rejected` (the server no longer accepts the API key). Plain `auth list` makes no requests.

### Read JSON output

Use `--json` for structured results. Postie also selects JSON when you set `POSTIE_MODE=agent` or send normal output to a pipe or file.

In normal output an error reads `Error: <message>`, followed by what to do next when there is a clear step, and a request reference for support. Scripts read `error.code` from the JSON envelope and the exit code below; people don't need either.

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
| `8` | Maintenance, unavailable, timeout, or refused redirect (`503` / network) |

### Retries and send confirmations

- Requests use `redirect: 'error'` so `Authorization: Bearer` headers are never forwarded to another host.
- Only idempotent `GET` requests are retried (up to 2 times on `429` or `503`). `POST` requests are never auto-retried.
- `postie mail send` requires `--yes`. For unattended sends, generate and save a unique `--operation-id` before starting the CLI. This lets you check the outcome even if the process dies. Otherwise the CLI generates a UUID.
- If submission loses its receipt, the error includes `error.operationId`, `error.outcome` set to `unknown`, and `retryable: false`. Check `postie mail deliveries get <operationId>` with the same profile and workspace. A missing status alone does not prove failure. Avoid resending or recreating an attachment draft until the outcome is confirmed.
- `postie mail messages delete-forever` requires both `--confirm` and `--yes`.

### Selecting and streaming results

```bash
postie mail messages list --mailbox me@example.com --q invoice --fields id,subject,from --all --max-items 50
postie dispatch list --folder /Reports --fields id,name,sizeBytes --all
postie workspaces list --fields id,name
postie mail mailboxes list --fields id,address,addresses --jsonl
```

- `--fields` selects top-level fields in the order given. See the command's `--help` or JSON help's `selectableFields`. Selection happens locally after the API responds. Objects such as `from` stay intact, nulls stay null and absent optional fields stay absent. Dispatch keeps the surrounding `data.items` structure in JSON.
- `--mailbox` accepts an ID, primary address or active alias. Address lookup needs `mail:read` and one exact, case-insensitive match in the selected workspace. Use an ID to skip lookup. Sender selection stays separate.
- Messages, workspaces and Dispatch items return one page by default. Use `--limit` for page size and `--all` to follow further pages. Mailboxes arrive in one response. A list is live and can change between requests.
- `--max-items N` caps the total and never enables further pages by itself. For Dispatch, either `--max-items` or `--all` enables paging at 100 items per request unless you specify `--limit`.
- Collected output stops with an error above 10,000 items or 16 MiB of compact item JSON. The request ID belongs to the last response. For larger exports, use `--jsonl --all` on paged commands.

#### Continuing a list

Keep the same account, location, filters and page size. Read the JSON `page` object or copy the next command shown in the terminal.

| Result | Next step |
| --- | --- |
| `nextCursor` contains a token | Pass it to `--cursor` with the original limit. |
| `resume` contains a token | The cap fell inside a page. Pass it to `--resume` to refetch that page and continue after the last emitted ID. Restart if the ID moved out of the page. |
| `nextCursor` is null | The list is complete. |

A CLI resume token is an opaque token tied to that exact query and account—keep it private and pass it only to `--resume` (never as an API cursor). Unpaged Dispatch results omit `page` and may be capped.

#### Streaming to a pipe

`--jsonl` writes one compact object per item, with no envelope, cursor or summary. Empty results produce no lines. It conflicts with `--json`. Check the exit status and use `set -o pipefail` in Bash pipelines. If a later request fails, earlier lines remain valid but incomplete. The error goes to stderr and the command exits nonzero. Use ordinary JSON when you need to resume.

## Command reference

This index highlights common options. Run `postie --help --all` for the full command tree, and any command with `--help` for all required arguments, options and examples.

| Group | Commands |
| --- | --- |
| Setup | `workspaces list`, `schema [--remote]`, `completion <shell>` |
| Diagnostics | `doctor [--profile NAME] [--workspace ID]` |
| Auth | `auth login [--no-browser]`, `auth import --token-stdin`, `auth status`, `auth list [--check]`, `auth use <profile> [--workspace ID]`, `auth logout` |
| Mailboxes & reads | `mail capabilities`, `mail mailboxes list`, `mail messages list [--since DATE]`, `mail messages get <id>`, `mail messages batch-get <id>...`, `mail messages attachments get <msgId> <attId> --out <path>`, `mail messages reply-context <id>`, `mail labels list`, `mail signatures list`, `mail recipients list`, `mail outbox list`, `mail outbox get <id>` |
| Actions | `mail actions run`, `mail actions undo <token>`, `mail actions mark-all-read`, `mail actions snooze`, `mail actions unsnooze`, `mail messages delete-forever <id> --confirm --yes` |
| Drafts | `mail drafts list`, `mail drafts get <id>`, `mail drafts save`, `mail drafts discard <id>`, `mail drafts attachments add\|get\|remove` |
| Sending | `mail send (--dry-run \| --yes) [--attach PATH]... [--signature ID] [--plain] [--operation-id <id>] [--immediate]`, `mail deliveries get <operationId>`, `mail deliveries cancel <operationId>`, `mail outbox retry <outboxId>` |
| Dispatch | `dispatch spaces list`, `dispatch list`, `dispatch resolve`, `dispatch info ID_OR_PATH`, `dispatch view ID_OR_PATH`, `dispatch download ID_OR_PATH`, `dispatch upload PATH [--dry-run]`, `dispatch create-folder`, `dispatch abort-upload`, `dispatch trash`, `dispatch restore`, `dispatch share-links list`, `dispatch share-links create ID_OR_PATH --access ACCESS [--dry-run]`, `dispatch share-links revoke` (see [Dispatch files](#dispatch-files)) |

Global flags include `--json`, `--profile <name>`, `--api-url <url>`, `--workspace <id>`, `--timeout <ms>`, `-V`/`--version`, `-h`/`--help`.

See the [changelog](CHANGELOG.md) for version details and the [contributor guide](CONTRIBUTING.md) for checks when changing commands.
