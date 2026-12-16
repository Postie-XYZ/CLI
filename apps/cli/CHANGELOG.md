# Postie CLI changelog

What changed in each version of `postie`, newest first. The [README](README.md) describes how everything works today.

## 1.0.1

Commands are reorganised so each one has a single, predictable place. Scripts that use the old names need updating. The old names are refused as unknown commands.

| 1.0.0 | 1.0.1 |
| --- | --- |
| `postie mailboxes`, `messages`, `labels`, `signatures`, `recipients`, `outbox`, `actions`, `drafts`, `send` | `postie mail mailboxes`, `mail messages`, and so on |
| `postie snooze`, `postie unsnooze` | `postie mail actions snooze`, `mail actions unsnooze` |
| `postie compose preview` | `postie mail send --dry-run` |
| `postie sends get`, `sends cancel` | `postie mail deliveries get`, `mail deliveries cancel` |
| `postie capabilities` | `postie mail capabilities` |
| `postie me` | `postie auth status` |
| `postie health` | `postie doctor` |
| `postie messages attachment download` | `postie mail messages attachments get` |
| `postie dispatch spaces` | `postie dispatch spaces list` |
| `postie dispatch mkdir` | `postie dispatch create-folder` |
| `postie dispatch uploads abort` | `postie dispatch abort-upload` |
| `postie dispatch share list`, `create`, `revoke` | `postie dispatch share-links list`, `create`, `revoke` |

- `mail messages list --since today` shows mail received since local midnight. `--since` also accepts `yesterday` or a date such as `2026-12-01`.
- `postie --help --all` prints every command as a tree, with arguments and a short description. Add it to a group, such as `postie mail --help --all`, to see only that group.

## 1.0.0

- First public open-source release under the Apache License 2.0, published to npm as `postie-cli`.
- Standalone repository (`Postie-XYZ/CLI`) with bundled shared client and terminal packages.
- Removed built-in staging defaults; production (`https://api.gopostie.xyz`) is the default, and custom or local servers use `--api-url` and `--client-id`.

## 0.9.0

- `messages list --label-scope direct` lists only mail with that label itself, leaving out its sublabels' mail.

## 0.8.0

- `postie doctor` checks the selected configuration and account, with redacted diagnostics for people and scripts.
- `--dry-run` previews sending mail, uploading files and creating share links. Results distinguish checked, blocked and unknown details. A preview never consumes stdin.

## 0.7.0

- Select fields, cap lists and stream JSON Lines for messages, workspaces, mailboxes and Dispatch items. Follow pages with `--all` and continue partial pages with `--resume`.
- Use a primary address or alias for `--mailbox`. Give Dispatch an absolute path for info, view, download or share creation.

## 0.7.0-rc.1

- On supporting servers, `dispatch list` accepts `--limit` and `--cursor` for one page at a time. `dispatch resolve /PATH` returns the file or folder ID and kind. Existing unpaged requests still work.

## 0.6.0

- Interactive Mail results show readable fields, plain text messages and next-page commands. Scripts keep the version 1 JSON envelope.
- JSON help describes options, conflicts, permissions and effects. Shell completion supports Bash, Zsh, Fish and PowerShell.
- Typos can suggest a correction. Commands reject unrelated flags, repeated single-value options and conflicting inputs. Use equals syntax for option values starting with two dashes.
- A send with an unknown outcome returns its operation ID and a status lookup. Automatic retries are unsafe in this case.

## 0.5.1

- **Help at every level.** Run any command group on its own to see the next choices. Add `-h` or `--help` to an operation for its arguments, options and examples. Missing arguments show the relevant usage in the terminal.

## 0.5.0

- **Checksums.** `dispatch upload` works out each file's SHA-256 before sending it and stores it with the file. The upload result, `dispatch info` and `dispatch list --json` show it. Files uploaded from the website, or to a server without checksum support, have none, and the upload result says so.
- **Folder paths.** `--folder` takes a path such as `/Transfer/2026` as well as an ID, for `upload`, `list` and `mkdir`. Search results show each item's folder.
- **`dispatch info <itemId>`.** Shows one file or folder: where it is, size, type, checksum, earlier versions and dates.
- **`auth list --check`.** Tries each saved profile against its own server and marks it `ok`, `expired` or `rejected`.
- **Sign-in renewal.** When WorkOS refuses a renewal, the error gives its reason and the exact command to sign in again. Commands running at the same time no longer sign each other out.
- **Help per command.** `postie dispatch --help` or `postie dispatch upload --help` shows only those commands. `postie dispatch` on its own does the same.
- **Plain errors.** Errors read `Error: <message>`, followed by what to do next when there's a clear step. The exit-code table is in the README, not the main help. JSON output is unchanged.

Checksums, folder paths in search results, and `dispatch info` need a Postie server with this release. On an older server, uploads and paths given to `--folder` still work.

## 0.4.6

- Profiles choose the server. A saved profile always uses the server it signed in to, and the CLI refuses to send its sign-in anywhere else.
- `--env` is removed. Use `--api-url` with `auth login` or `auth import`, and `--profile` to switch.

## 0.4.5

- `auth login` no longer crashes on a machine without a desktop. With no screen, or over SSH, it prints the link and code to open on another device.
