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

## Trying your changes locally

The `postie-dev` command runs the CLI from the checkout or git worktree your shell is in. Your installed `postie` keeps working as before, so a branch can be tried side by side with the released version.

Install it once, from any checkout (macOS and Linux):

```bash
npm run dev:install
```

This writes `postie-dev` to `~/.local/bin`. Set `POSTIE_DEV_BIN_DIR` to use another folder that is on your `PATH`. The installed command finds the current checkout each time it runs, so it does not need reinstalling when you add, switch, or delete worktrees.

Then run commands from anywhere inside a checkout:

```bash
postie-dev --help
postie-dev mail --help
```

Each run:

1. Installs dependencies with `npm ci` if the checkout has none yet.
2. Rebuilds `apps/cli/dist/cli.js` from the current source.
3. Runs it, storing saved logins in `~/.config/postie-dev/profiles.json` instead of your normal profiles file. Set `POSTIE_CONFIG_PATH` to use a different file.

Without installing, run `npm run dev -- <command>` from the repository root. On Windows, use this form.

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
