# Postie CLI

Use `postie` in your terminal to read and send Mail, manage contacts and calendars, and work with Dispatch files.

## Install

Requires Node.js 22 or newer:

```bash
npm install -g postie-cli
postie --version
```

See [apps/cli/README.md](./apps/cli/README.md) for other install options (`npx`, `pnpm`, `bun`, project install), signing in, and how to use Mail, contacts, calendars and Dispatch.

## Documentation

- [CLI usage and reference](./apps/cli/README.md)
- [Changelog](./apps/cli/CHANGELOG.md)
- [Development setup](./DEVELOPMENT.md)
- [Contributing](./CONTRIBUTING.md)
- [Releasing](./RELEASING.md)
- [Security policy](./SECURITY.md)

## Quick development start

```bash
npm ci
npm run check
npm run smoke:pack
```

See [DEVELOPMENT.md](./DEVELOPMENT.md) for workspace layout, `postie-dev`, and API contract updates.

## License

Licensed under the [Apache License, Version 2.0](./LICENSE).
