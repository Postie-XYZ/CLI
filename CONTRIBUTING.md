# Contributing to Postie CLI

Thank you for contributing to Postie CLI.

## Local setup

See [DEVELOPMENT.md](./DEVELOPMENT.md) for workspace layout, running tests, trying changes locally with `postie-dev`, and updating the API contract.

## Pull requests

- Keep changes focused and include tests for behavioural regressions.
- Run `npm run check` and `npm run smoke:pack` before opening a PR.
- Update [apps/cli/README.md](./apps/cli/README.md) and [apps/cli/CHANGELOG.md](./apps/cli/CHANGELOG.md) when user-visible CLI behaviour changes.
- Follow the [command rules](./.agents/docs/command-rules.md) when adding, moving or renaming a command.
- Follow the [documentation principles](./.agents/docs/documentation-principles.md) when editing docs.
- All contributions are accepted under the [Apache License, Version 2.0](./LICENSE).

## Releases

Maintainers follow [RELEASING.md](./RELEASING.md).
