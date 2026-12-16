# Postie CLI

Official command-line tools for the Postie `/v1` API (Mail and Dispatch).

## Packages

| Package | npm | Binary | Description |
| --- | --- | --- | --- |
| [`apps/cli`](./apps/cli) | [`postie-cli`](https://www.npmjs.com/package/postie-cli) | `postie` | Everyday Mail and Dispatch CLI for people, scripts, and agents. |

Shared internal packages (`packages/client` and `packages/cli-common`) are private to this workspace and bundled into the published executable.

## Install

Requires Node.js 22 or newer.

```bash
npm install -g postie-cli
postie --version
```

Or run without installing globally:

```bash
npx postie-cli --help
```

See [`apps/cli/README.md`](./apps/cli/README.md) for authentication, profiles, Mail, and Dispatch usage.

## Development

```bash
npm ci
npm run check
```

`npm run check` verifies the generated OpenAPI contract metadata (`contracts/openapi.v1.json`), runs TypeScript typechecking, executes all tests, and builds the bundled executable.

## License

Licensed under the [Apache License, Version 2.0](./LICENSE).
