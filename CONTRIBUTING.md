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

The `postie-dev` command runs the CLI from the copy of the repository you are working in, including git worktrees. It does not affect your installed `postie`, so you can use both side by side.

Install it once from the repository (macOS and Linux):

```bash
npm run dev:install
```

This writes `postie-dev` to `~/.local/bin`. Set `POSTIE_DEV_BIN_DIR` to use another folder that is on your `PATH`. Each time it runs, it uses the repository folder you are in, so you install it only once, however many worktrees you use.

Then run commands from any folder inside the repository:

```bash
postie-dev --help
postie-dev mail --help
```

Each run:

1. Installs dependencies with `npm ci` if they are missing.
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
- Follow the [command rules](./.agents/docs/command-rules.md) when adding, moving, or renaming a command.
- All contributions are accepted under the [Apache License, Version 2.0](./LICENSE).
