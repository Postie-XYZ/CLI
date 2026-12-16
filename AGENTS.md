# Agent Rules

Operational rules for agents working in `Postie-XYZ/CLI`.

## Authority Order

1. What Conor asks for now.
2. Current code in this repository.
3. Current docs in this repository (`README.md`, `apps/cli/README.md`, `CONTRIBUTING.md`, `RELEASING.md`, `SECURITY.md`).
4. Older issues and pull requests (historical context only).

## Communication

- Use short, plain sentences. Lead with the answer or result. Avoid jargon, repeated caveats, and filler.
- **Play intent back first:** for anything larger than a small fix, summarise your understanding in 2–3 plain sentences and wait for Conor's confirmation before building.

## Approval Gates

Always stop and wait for Conor's explicit approval before:

- **Merging any PR** (approval applies to that PR only).
- **Pushing a release tag or triggering a publish workflow** (`postie-cli-v*` or `publish.yml`).
- **Opening or closing a GitHub issue.**
- **Changing repository settings, branch/tag rulesets, or publishing configuration.**

## Working Loop, Git, and PRs

Never commit or push directly to `main`. Work on a git worktree created off `main`; on that worktree, run steps 1–5 without pausing for permission, then stop for Conor's merge approval:

0. **Start on a worktree off `main` in the T3 worktrees folder.** Use the worktree T3 Code creates for the thread. To create one yourself, put it in `~/.t3/worktrees/<repo-folder>/<n>-<slug>`, for example `git worktree add ~/.t3/worktrees/<repo-folder>/<n>-<slug> -b <n>-<slug> origin/main`. Never create worktrees beside or inside the main checkout. Do all edits, commits, and checks there. An issue can need several PRs: after a merge, keep the same worktree and start the next branch from the latest `origin/main` (`git switch -c <n>-<slug> origin/main`).
1. **Confirm the issue number** from `Postie-XYZ/CLI` (`gh issue list --repo Postie-XYZ/CLI` or branch history) or ask Conor up front. Never invent an issue number.
2. **Make the change and run full local checks** (`npm run check && npm run smoke:pack`). Update `apps/cli/README.md`, `apps/cli/CHANGELOG.md`, and root docs in the same PR when behaviour changes.
3. **Commit as Mr Postie** (never as Conor, and never run `git config user.name`/`user.email`):
   ```bash
   git -c user.name="Mr Postie" -c user.email="postie@cjri.uk" commit -m "#<n> <summary>"
   ```
   Verify with `git log -1 --format='%an <%ae>'` (`Mr Postie <postie@cjri.uk>`). One line, max 100 chars, no `Co-Authored-By` or agent name. Stage only files for that change.
4. **Push the feature branch:**
   ```bash
   git push origin HEAD:<branch>
   ```
   Never force-push, merge, rebase, reset, or stash without explicit permission.
5. **Open a PR via `gh`** (`~/.local/bin/gh`) and wait for CI until green. If `gh auth status` is not logged in, stop and report it.
   - Title: `#<n> <summary>`. Body starts with `Refs #<n>` (never `Closes`/`Fixes`/`Resolves`), followed by `## What changed`, `## How I checked`, `## Not done or unsure`, and `## After merge`. Edit the PR body in place when the branch changes.
   - Report the PR URL, issue URL, and post-merge requirements, then ask Conor whether to merge.
6. **Merge only on Conor's explicit instruction:** `gh pr merge <n> --squash` (never merge with unanswered review comments).
7. **After merge:** confirm `main` CI is green (`gh run list --repo Postie-XYZ/CLI --branch main --limit 1`), post the completion comment on the issue, tell Conor whether an npm release is needed (see [RELEASING.md](./RELEASING.md)), and, if Conor has said the issue's work is finished, let him know it is ready for him to close.
8. **Offer to clean up only when the issue is finished:** do not offer after every merge. Once Conor says the issue's work is done, ask whether to delete the worktree and pull the latest `main`. Do it only after he says yes, and confirm every PR merged with no uncommitted or unpushed work before deleting.

## GitHub Issues

- **Never open an issue unless Conor explicitly asks.** Never close issues; Conor closes them after review.
- **Never change an issue title.** Do not rewrite or replace an issue's existing description without explicit permission.
- Write issues in plain words without unnecessary code jargon.
- **Completion comment (one comment, ~120 words max):**
  ```markdown
  **What changed:** <plain summary>
  **How I checked:** <what was tried, including opposite cases — not check counts>
  **Not done or unsure:** <plainly, or "Nothing">
  PR: <link>
  ```

## Repository Scope and Security

- This repository is **public** and licensed under the [Apache License 2.0](./LICENSE).
- Never commit secrets, tokens, internal hostnames, staging URLs, staging WorkOS client IDs, or private server internals.
- Production (`https://api.gopostie.xyz`) is the only built-in server default. Custom or local servers are configured at runtime via `--api-url` and `--client-id`.
- Never test against production (`api.gopostie.xyz`). Use mocked/local endpoints in tests.

## Workspace Rules

- `apps/cli` (`postie-cli`) is the published npm package. It bundles all workspace code into `dist/cli.js` and must declare **no** runtime `dependencies`.
- `packages/cli-common` and `packages/client` remain private workspace packages.
- `contracts/openapi.v1.json` is the pinned public `/v1` specification. Whenever it changes, run `npm run contract:generate` so `packages/client/src/generated/contract.ts` stays in sync.

## Testing and Verification

Run both commands before committing or opening a pull request:

```bash
npm run check
npm run smoke:pack
```

Every committed test must catch a concrete behavioural regression (auth/profile boundary, protocol/API contract, parser/validation edge case, or CLI state transition).

## Command Rules

Read [.agents/docs/command-rules.md](.agents/docs/command-rules.md) before adding, moving, or renaming a CLI command.

## Documentation Rules

Read [.agents/docs/documentation-principles.md](.agents/docs/documentation-principles.md) before writing or editing any documentation.

## Releases

- Follow [RELEASING.md](./RELEASING.md).
- Never run `npm publish` directly or add static npm tokens to workflows. Releases are staged through `.github/workflows/publish.yml` (`npm-publish` environment) and approved by Conor on GitHub and npmjs.com.
