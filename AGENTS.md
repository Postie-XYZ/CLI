# Agent Rules

Operational rules for agents working in `Postie-XYZ/CLI`.

## Repository Scope

- This repository is **public** and licensed under the [Apache License 2.0](./LICENSE).
- Never commit secrets, tokens, internal hostnames, staging URLs, staging WorkOS client IDs, or private server internals.
- Production (`https://api.gopostie.xyz`) is the only built-in server default. Custom or local servers are configured at runtime via `--api-url` and `--client-id`.

## Workspace Rules

- `apps/cli` (`postie-cli`) is the published npm package. It bundles all workspace code into `dist/cli.js` and must declare **no** runtime `dependencies`.
- `packages/cli-common` and `packages/client` remain private workspace packages.
- `contracts/openapi.v1.json` is the pinned public `/v1` specification. Whenever it changes, run `npm run contract:generate` so `packages/client/src/generated/contract.ts` stays in sync.

## Verification

Run both commands before committing or opening a pull request:

```bash
npm run check
npm run smoke:pack
```

`npm run smoke:pack` packs `apps/cli`, installs the tarball into an isolated temporary directory, verifies zero runtime dependencies, and executes the bundled `postie` binary.

## Documentation Rules

Read [.agents/docs/documentation-principles.md](.agents/docs/documentation-principles.md) before writing or editing any documentation.

- Lead with human context and use plain, direct present-tense language.
- Omit casual filler, PR diff commentary, and historical issue/migration noise.
- Keep one home per topic and link between `README.md`, `apps/cli/README.md`, `CONTRIBUTING.md`, `RELEASING.md`, and `SECURITY.md`.

## Releases

- Follow [RELEASING.md](./RELEASING.md).
- Never run `npm publish` directly or add static npm tokens to workflows. Releases are staged through `.github/workflows/publish.yml` and approved by a maintainer on GitHub and npmjs.com.
