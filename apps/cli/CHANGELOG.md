# Postie CLI changelog

What changed in each version of `postie`, newest first. The [README](README.md) describes how everything works today.

## 1.1.0

Manage your contacts and calendars from the terminal.

- New `postie mail contacts list` and `postie mail contacts get` show the contacts saved in a mailbox.
- New `postie mail calendars list` shows your calendars, and those shared with you or your groups.
- New `postie mail calendars events list` shows what is on between two dates (the next seven days by default), and `postie mail calendars events get` shows one event.
- New `postie mail contacts save` and `postie mail contacts delete` create, change and delete contacts.
- New `postie mail calendars events save` and `postie mail calendars events delete` create, change and delete events, for one date of a repeating event, that date and later ones, or all of them. Saving an event with guests emails them and needs `--yes`.
- `postie schema` shows `null` as the CLI command of an API operation that has none.

## 1.0.3

- `postie auth login` now opens Postie's account chooser (`/cli/sign-in`) before the device code screen so you can see and pick which account you are signing in to, or sign in to another account. Custom non-`api.` hosts continue to open the WorkOS verification URL directly.
- `postie auth login` without `--profile` now asks for a profile name (suggesting one from the email domain, such as `conor@gopostie.xyz` → `gopostie`) on your first sign-in too, instead of automatically naming it `default`. From a script, the first sign-in uses the suggested name and additional accounts require `--profile`.

## 1.0.2

Signing in to a second account no longer overwrites the first. Each account keeps its own profile.

Two changes affect scripts:

| 1.0.1 | 1.0.2 |
| --- | --- |
| `auth login --profile NAME` and `auth import --profile NAME` made `NAME` the active profile | The active profile stays the same unless none is active yet. Run `postie auth use NAME` to switch. |
| `auth login` and `auth import` overwrote a saved profile without asking | A profile that holds a different account is replaced only after you confirm, or with `--replace` |

- `postie auth login` without `--profile` refreshes the profile of an account that is already saved. For a new account, it asks for a profile name and suggests one from the email domain (`conor@gopostie.xyz` → `gopostie`). From a script, it refuses and asks for `--profile`.
- When a profile's session is replaced, Postie signs it out on the server. When a sign-in is refused or cancelled, Postie signs out the new session and saves nothing.
- `postie auth login` and `postie auth import` say whether the saved profile is now active, and which profile was active before.
- New `postie auth rename OLD NEW` renames a saved profile. The active profile stays active.
- `postie auth use` with no name lists the saved profile names in its error.
- `postie auth logout` says which profile became active after removing the active one.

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
