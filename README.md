# Postie CLI

Command-line tools for the Postie `/v1` API (Mail and Dispatch).

## Packages

| Package | npm | Binary | Description |
| --- | --- | --- | --- |
| [`apps/cli`](./apps/cli) | [`postie-cli`](https://www.npmjs.com/package/postie-cli) | `postie` | Mail and Dispatch CLI for people, scripts, and agents. |

Shared internal packages (`packages/client` and `packages/cli-common`) are private to this workspace and bundled into the published executable.

## Install

Requires Node.js 22 or newer.

| Use case | Command |
| --- | --- |
| Global install (everyday use) | `npm install -g postie-cli` |
| Alternative package managers | `pnpm add -g postie-cli` or `bun add -g postie-cli` |
| One-off / CI / agents (no install) | `npx postie-cli --help` |
| Project dependency (pinned version) | `npm install --save-dev postie-cli` |
| From source (contributors) | `git clone https://github.com/Postie-XYZ/CLI.git && cd CLI && npm ci && npm run build && npm link --workspace postie-cli` |

Verify the installation:

```bash
postie --version
```

See [`apps/cli/README.md`](./apps/cli/README.md) for authentication, profiles, Mail, and Dispatch usage.

## Documentation

- [CLI usage and command reference](./apps/cli/README.md)
- [Contributing](./CONTRIBUTING.md)
- [Releasing](./RELEASING.md)
- [Security policy](./SECURITY.md)

## Development

```bash
npm ci
npm run check
npm run smoke:pack
```

`npm run check` verifies the generated OpenAPI contract metadata (`contracts/openapi.v1.json`), runs TypeScript typechecking, executes all tests, and builds the bundled executable. `npm run smoke:pack` verifies the packed tarball in an isolated directory.

To try a branch next to your installed `postie`, use `postie-dev`; see [Trying your changes locally](./CONTRIBUTING.md#trying-your-changes-locally).

## License

Licensed under the [Apache License, Version 2.0](./LICENSE).
