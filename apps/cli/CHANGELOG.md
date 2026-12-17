# Postie CLI changelog

What changed in each version of `postie`, newest first. The [README](README.md) describes how everything works today.

## Unreleased

Signing in to a second account no longer overwrites the first.

- `postie auth login` keeps each account in its own profile. A new account without `--profile` is asked for a name, or refused from a script. An existing profile holding another account is replaced only after confirmation or with `--replace`, and the replaced session is signed out on the server.
- `postie auth login --profile NAME` and `postie auth import --profile NAME` no longer change the active profile unless none is active yet. Use `postie auth use NAME` to switch.
- `postie auth import` refuses to overwrite a saved profile without `--replace`.
- New `postie auth rename OLD NEW`.
- `postie auth use` with no name says which profiles are saved.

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
