# Publishing this starter

This repository is a **starter-authoring package**. Publishing distributes the
starter's `starter.yaml`, executable, templates, and overlays; it does not
publish an application rendered by the starter.

This guide is created by `starter-publish install` as a starting point for
maintainers. You may edit it for this repository. Running `install` again
preserves existing guide content rather than replacing your changes.

## One-time configuration

The installer configures `.github/workflows/starter-publish.yml` and aligns
`package.json.files` with the paths declared in `starter.yaml`:

```bash
pnpm exec starter-publish install
```

The repository must have one working `package.json.bin` entry and the
runtime dependencies needed by that executable. For starters created with
`@mood481/starter-cli`, `starter new` or `starter setup` provides the
render wrapper; the publisher does not create it.

In GitHub, open **Settings → Secrets and variables → Actions**:

- Set secret `GITEA_TOKEN` to a Gitea token with package read/write access.
  The release workflow scopes it to the **Publish to Gitea** step and, as a
  fallback (see below), to the dependency-install step of trusted runs; it is
  never a workflow- or job-wide environment variable.
- Optionally set secret `GITEA_READ_TOKEN` to a read-only Gitea token. Trusted
  runs prefer it for the `--ignore-scripts` dependency-install step and fall
  back to `GITEA_TOKEN` when it is unset (anonymous installation is attempted
  only when neither is configured); pull-request runs in ordinary CI stay
  anonymous. If the registry is unreachable or rejects the install, the step
  fails visibly instead of skipping validation.
- Optionally set variable `GITEA_NPM_REGISTRY` to the approved Gitea npm
  endpoint. Default: `https://git.mood481.es/api/packages/mood/npm/`.

The registry scope is configured by `actions/setup-node` at runtime. Do not
commit an `.npmrc` containing a token; no `.npmrc.example` is required.

Both workflows provision the authoring toolchain explicitly: Go from
`template/go.mod` via `actions/setup-go` (`go-version-file: template/go.mod`),
Node.js `24.20.0` (the declared `>=24.20.0` floor; locally `.nvmrc` selects
the same), and pnpm `11.25.0` via Corepack (`corepack enable` and
`corepack prepare pnpm@11.25.0 --activate`, matching `packageManager`). They
install with `pnpm install --frozen-lockfile --ignore-scripts`.

Ordinary CI (`.github/workflows/ci.yml`) runs `pnpm validate` for pull
requests targeting `devel` or `main` and pushes to `devel`, with
`contents: read` only and no publication step. The release workflow runs the
same gate on the exact commit checked out for the triggering tag or dispatch
event, then checks the release plan, and only then publishes using the
scoped Gitea token. It has GitHub `contents: read` permission. Some pnpm versions can report
`Skipped OIDC: ... INCORRECT_PERMISSIONS` during publication: this indicates
OIDC-based trusted publishing was unavailable. Our workflow uses
`GITEA_TOKEN` instead, so this warning alone does not mean publishing failed.
Do not grant `id-token: write` solely to hide that warning.

## Validate and inspect the package

Keep `package.json.version` at a **stable** `X.Y.Z`. The publisher derives
prerelease versions only in temporary staging; it does not rewrite the
committed version.

```bash
pnpm install --frozen-lockfile --ignore-scripts --offline
pnpm validate
./node_modules/.bin/starter-publish pack
./node_modules/.bin/starter-publish plan --prerelease devel.0
./node_modules/.bin/starter-publish publish --prerelease devel.0 --dry-run
```

These local checks stay offline. Install with `--offline` so the install
uses only the local pnpm store and fails visibly, reporting the missing
prerequisite, instead of contacting the registry when the dependencies have
not been provisioned there yet. Invoke the installed binary directly rather
than through `pnpm exec`: the `pnpm exec` wrapper can run a lockfile
supply-chain policy check that contacts the registry, so evidence gathered
that way would not be local.

The `pack` command creates a tarball under `dist/` by default without
uploading it. Inspect the packaged contents, especially executable permissions,
templates, overlays, and special files such as `.gitignore`.

### Local release preparation (no publication)

All release evidence for this starter is obtained locally; publication stays
an authorized, separately triggered operation. `publish --dry-run` prints the
plan and neither builds an upload nor contacts the registry, and `pack`
only writes a local tarball — inspect it separately, for example with
`tar -tzf dist/<tarball>.tgz`.

Exercise the accepted and rejected plan combinations locally by simulating
the release-event variables the workflow sets:

```bash
# Stable tag v0.1.0 -> 0.1.0 on latest
GITHUB_ACTIONS=true GITHUB_EVENT_NAME=push GITHUB_REF_TYPE=tag \
  GITHUB_REF_NAME=v0.1.0 PUBLISH_RELEASE=true \
  ./node_modules/.bin/starter-publish plan

# Prerelease tags v0.1.0-devel.0 / v0.1.0-beta.0 -> devel / next dist-tags
GITHUB_ACTIONS=true GITHUB_EVENT_NAME=push GITHUB_REF_TYPE=tag \
  GITHUB_REF_NAME=v0.1.0-beta.0 PUBLISH_RELEASE=true \
  ./node_modules/.bin/starter-publish plan

# Manual dispatch suffix -> corresponding prerelease version
PUBLISH_PRERELEASE=rc.0 ./node_modules/.bin/starter-publish plan

# Rejected: mismatched tag (v9.9.9), unsupported suffix (--prerelease
# gamma.0), and a prerelease suffix combined with a release tag.
```

`pnpm validate` also covers consumption of the starter itself: its tests
render both modes from the checkout and from a locally packed
`starter-publish pack` tarball, run the generated projects offline
(`GOPROXY=off`, vendored Cobra, empty module cache), and check the generated
CLI packaging and release-workflow contracts, distinguishing the starter
package from the generated CLI package. A version already present in the
registry cannot be overwritten; the publisher has no overwrite path.

You can also pack the starter directly using `pnpm pack` when its own
`package.json.files` is already complete. The publisher's `pack` command
additionally stages an isolated copy and discovers declared sources.

## Publish a prerelease

Use the installed GitHub Actions **Publish starter package** workflow and
**Run workflow**, entering the prerelease suffix:

- `devel.0` uses the `devel` dist-tag.
- `alpha.0`, `beta.0`, or `rc.0` use the `next` dist-tag.

You can also publish a prerelease locally with a suitable Gitea token:

```bash
GITEA_TOKEN=... pnpm exec starter-publish publish --prerelease devel.0
```

Supply the token securely in your shell or secret manager rather than
committing it to a script. A version already present in Gitea cannot be
re-published: choose the next prerelease number.

## Publish a stable release

After validating the exact commit, make sure `package.json.version` is the
desired stable version, e.g. `0.1.0`:

```bash
git tag v0.1.0
git push origin v0.1.0
```

The matching tag event runs the GitHub Actions workflow and publishes under
the `latest` dist-tag. The workflow also accepts version-matching prerelease
tags, such as `v0.1.0-beta.0`; those publish with `next` instead of `latest`.
A mismatched tag is rejected. The tool refuses to publish stable releases
from a local invocation.

## Maintenance

When you change template or overlay paths in `starter.yaml`, rerun
`starter-publish install` to synchronize the committed `files` allowlist
and check the workflow. The publishing commands independently recalculate
the required source paths when they prepare the temporary package. This
repository maintains its installed release workflow locally (explicit Go
provisioning from `template/go.mod` and credential scoping to single steps),
so review the workflow diff before re-running `install`: the installer
refuses to replace a diverged publish workflow instead of silently
overwriting those local specializations.

The published package uses `docs/README.package.md` as its root README
if that file exists; otherwise, it uses `README.md`. This guide is for
starter maintainers and is not part of the distributed package unless you
explicitly include it in `package.json.files`.

If a publishing workflow already exists under a different name, the installer
refuses to create a competing workflow. Migrate it deliberately rather than
running two release processes.
