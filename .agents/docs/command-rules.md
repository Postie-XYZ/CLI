# Command Rules

These rules decide where a `postie` command lives and what it is called. Following them keeps the command list predictable: once someone knows one part of the CLI, they can guess the rest. Read this before adding, moving, or renaming a command.

## Placement

| Level | What belongs there | Examples |
| --- | --- | --- |
| Root | Products, and commands about the CLI itself or your sign-in | `mail`, `dispatch`, `auth`, `doctor`, `workspaces`, `completion`, `schema` |
| Product | Everything that works with that product's data | `mail drafts`, `mail capabilities`, `dispatch upload` |
| Group | One kind of thing inside a product | `mail messages`, `mail drafts attachments` |

- A command that only works with one product goes under that product, never at the root.
- When a product has one main kind of thing, its commands sit directly under the product. Dispatch works with files and folders, so it uses `dispatch upload` rather than `dispatch items upload`.
- Commands are at most four words deep, for example `postie mail drafts attachments add`.

## Names

- **Groups are plural nouns:** `messages`, `drafts`, `attachments`, `share-links`, `spaces`.
- **Commands are verbs:** `list`, `get`, `save`, `send`. When a command sits directly under a product and needs a noun to be clear, join them with a hyphen, verb first: `create-folder`, `abort-upload`.
- **A command that shows one fixed thing is named after it:** `auth status`, `mail capabilities`.
- **A word is either a group or a command, never both.** `mail send` sends mail, so checking or cancelling a send lives in a separate `mail deliveries` group. Avoid group names that differ from a command by one letter, such as `send` and `sends`.
- **Use full words in lower case,** joined by hyphens: `reply-context`, `mark-all-read`.

Use the same verb for the same job everywhere:

| Verb | Meaning |
| --- | --- |
| `list` | Show many items, with paging |
| `get` | Show or download one item |
| `create` | Make a new item |
| `save` | Create or update an item in one step |
| `add` / `remove` | Attach or detach something from a parent item |
| `delete` | Remove an item for good. Needs `--yes` |
| `cancel` | Stop something that has not finished |
| `undo` | Reverse an action that has finished |

Dispatch works like a file manager, so its file and folder commands use file words: `upload`, `download`, `info`, `view`, `trash`, `restore`.

## One command per job

- Each job has exactly one command. Do not add a second command, alias, or shortcut that does the same thing.
- A preview is the `--dry-run` option on the command it previews, not a separate command.
- When an API operation serves an existing command, map it to that command instead of adding a new one. For example, `doctor` checks that the server is answering, so there is no separate health command.
- When a command moves or is renamed, the old name is removed. Record the change in `apps/cli/CHANGELOG.md` and update `apps/cli/README.md`.
