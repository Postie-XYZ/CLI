# Contributing to Postie CLI

Thank you for contributing to Postie CLI.

## Setup

Requires Node.js 22+.

```bash
npm ci
npm run check
```

## Structure

- `apps/cli/` — the `postie-cli` npm package (`postie` executable).
- `packages/client/` — shared HTTP, authentication, profile, validation, and generated contract metadata.
- `packages/cli-common/` — shared terminal output, error handling, and browser helpers.
- `contracts/openapi.v1.json` — pinned public `/v1` OpenAPI specification.

## Updating the API contract

When `contracts/openapi.v1.json` is updated, regenerate the typed contract metadata and verify checks pass:

```bash
npm run contract:generate
npm run check
```

## Releases

Maintainers follow [RELEASING.md](./RELEASING.md).

## Pull requests

- Keep changes focused and include tests for behavioural regressions.
- Update `apps/cli/README.md` and `apps/cli/CHANGELOG.md` when user-visible CLI behaviour changes.
- All contributions are accepted under the [Apache License, Version 2.0](./LICENSE).
