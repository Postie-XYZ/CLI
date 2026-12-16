# Releasing Postie CLI

Releases publish `postie-cli` to npm through GitHub Actions Trusted Publishing (OIDC) and npm staged publishing. No static npm tokens are stored in this repository, and merging to `main` never publishes a package automatically.

## Release Procedure

1. **Sync the API contract (when `/v1` changes).** Copy the public OpenAPI specification into `contracts/openapi.v1.json`, update `contracts/source.json`, and regenerate the client metadata:
   ```bash
   npm run contract:generate
   ```
2. **Update version and changelog.** Bump `version` in `apps/cli/package.json` and add a matching section at the top of `apps/cli/CHANGELOG.md`.
3. **Run local verification.** Confirm contract metadata, types, tests, bundle build, and isolated tarball installation all pass:
   ```bash
   npm run check
   npm run smoke:pack
   ```
4. **Merge to `main`.** Open a pull request and confirm GitHub Actions CI passes on every supported Node version.
5. **Push a release tag.** Tag the commit on `main` using `postie-cli-v<version>` (matching `apps/cli/package.json`):
   ```bash
   git tag -a postie-cli-v1.0.1 -m "postie-cli 1.0.1"
   git push origin postie-cli-v1.0.1
   ```
6. **Approve staging in GitHub Actions.** The `Publish postie-cli` workflow pauses at the `npm-publish` environment. Review the run and click **Approve and deploy**.
7. **Approve publication on npm.** GitHub Actions runs `npm stage publish --provenance --access public`, placing the signed tarball in the npm staging queue. Review and approve the staged version on npmjs.com with 2FA to make it live.
8. **Publish the GitHub Release.** Create a GitHub Release for the tag with the corresponding `CHANGELOG.md` notes.

## Security Model

| Control | Purpose |
| --- | --- |
| GitHub Actions OIDC (Trusted Publishing) | Eliminates long-lived npm tokens from repository secrets. |
| `npm-publish` environment | Requires maintainer approval in GitHub and restricts runs to `postie-cli-v*` tags. |
| npm staged publishing | Blocks direct `npm publish` from CI; a maintainer must approve every version on npmjs.com with 2FA. |
| Sigstore provenance (`--provenance`) | Cryptographically links the npm tarball to this repository, commit, and workflow. |

## Recovery

Published npm versions are immutable. If a release is defective, publish a corrected patch version following the steps above and document the recommended version in the release notes.
