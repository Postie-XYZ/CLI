# Development

How to set up this repository locally, run checks and test your changes side by side with an installed `postie`.

## Requirements

- Node.js 22 or newer

## Workspace layout

- `apps/cli/` — the published `postie-cli` npm package (`postie` executable), bundled with no runtime dependencies.
- `packages/client/` — private HTTP, auth, profile, validation and generated API contract metadata.
- `packages/cli-common/` — private terminal formatting, error handling and browser helpers.
- `contracts/openapi.v1.json` — pinned public `/v1` OpenAPI specification.

## Setup and checks

Install dependencies and run the full check suite from the repository root:

```bash
npm ci
npm run check
npm run smoke:pack
```

- `npm run check` verifies the generated OpenAPI contract metadata, runs TypeScript typechecking, executes all tests and builds `apps/cli/dist/cli.js`.
- `npm run smoke:pack` packs `apps/cli` into a tarball and verifies it installs and runs in an isolated directory.

## Trying your changes locally

Use `postie-dev` to run the CLI from the checkout or git worktree you are currently in without affecting your installed `postie`.

Install it once (macOS and Linux):

```bash
npm run dev:install
```

This writes `postie-dev` to `~/.local/bin` (set `POSTIE_DEV_BIN_DIR` for another directory on your `PATH`). Then run commands from anywhere inside a checkout:

```bash
postie-dev --help
postie-dev mail --help
```

Each run installs missing dependencies, rebuilds `apps/cli/dist/cli.js` from the current source and stores saved profiles in `~/.config/postie-dev/profiles.json` (override with `POSTIE_CONFIG_PATH`).

Without installing `postie-dev` — or on Windows — run from the repository root:

```bash
npm run dev -- --help
```

## Updating the API contract

`contracts/openapi.v1.json` is a copy of the published `/v1` specification. Keep production as its only entry under `servers`, because this repository is public.

When it changes, regenerate the client contract metadata and re-run checks:

```bash
npm run contract:generate
npm run check
```
