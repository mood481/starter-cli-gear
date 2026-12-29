# @mood481/starter-cli-go

Reusable starter for CLI Starter.

This is a **starter-authoring repository**, not the application or module it will
generate. Complete `starter.yaml` and the selected template sources before publishing.

## Contents

- `starter.yaml`: starter identity, enabled modes, templates, overlays,
  variants, and placeholder requirements.
- `template/`: shared Go and npm packaging sources with `__PLACEHOLDER__` tokens, including `go.mod`, `cmd/cli`, `internal/cli`, vendored Cobra dependencies for offline builds, the CLI `package.json`, `bin/launch.mjs` and `scripts/build-binaries.mjs`. It carries no `.editorconfig`, so module renders inherit the host's editor settings.
- `modes/standalone/overlay/`: standalone README, `.editorconfig`, `.gitignore`, a root npm release workflow and its `vX.Y.Z` tag guard.
- `modes/module/overlay/`: module README, `project.json` Nx targets for Go build/test/vet, a module-scoped pnpm/Nx release workflow and `.gitignore`.

- `variants/`: optional overlays owned by the starter.
- `docs/render.yaml`: request for the configured default mode.
- `docs/examples/`: sample requests for both canonical modes.
- `package.json`: **authoring** tools and dependencies (pnpm), npm render executable, and package `files`.
- `.nvmrc` and `.editorconfig`: authoring environment configuration.
- `bin/starter-render.mjs`: generic `@mood481/starter-renderer` delegation for consumers.

Starter ID: `starter-cli-go`
Enabled modes: `standalone, module`
Default mode: `module`
Template layout: `overlay`


The repository is created with pnpm pinned to the version bundled by the starter
CLI. Authors may update `packageManager` and `engines.pnpm` together. This pin
does **not** determine whether a project rendered from the starter uses npm or pnpm.
The project package manager belongs to its template/overlay and render inputs.

## Authoring workflow

1. Complete `starter.yaml` and its active global and mode-specific sources.
2. Keep source layout and required placeholders consistent for each enabled mode.
   Module mode additionally requires `MODULE_PATH`, the module path relative to
   the receiving workspace root; it must match `paths.target`. Standalone mode
   does not require it.
3. Provide concrete placeholder values in the relevant render example.
4. Provision the authoring toolchain explicitly, install authoring
   dependencies from the lockfile, and validate. Authoring requires Node.js
   `>=24.20.0` (see `.nvmrc`), pnpm `11.25.0` as declared by `packageManager`
   and activated through Corepack (`corepack enable` followed by
   `corepack prepare pnpm@11.25.0 --activate`), and Go `1.27` as declared by
   `template/go.mod`:

```bash
pnpm install --frozen-lockfile --ignore-scripts
pnpm validate
```

`pnpm validate` runs `starter-validate` and the starter render tests. The tests
render both modes, including from the `starter-publish pack` tarball, and run
the generated Go build, tests and vet offline. They also build the generated
CLI's four npm binaries, pack its package with `npm pack --offline`, and check
both release workflows and their tag guards. They also check the authoring
workflows under `.github/workflows/`.

Ordinary CI (`.github/workflows/ci.yml`) runs the same provisioning and
`pnpm validate` for pull requests targeting `devel` or `main` and pushes to
`devel`, with `contents: read` only. It never publishes: installation is
anonymous for pull requests, and only a trusted non-PR run may use a token
scoped to the `--ignore-scripts` install step — the optional read-only
`GITEA_READ_TOKEN` when configured, otherwise `GITEA_TOKEN` as fallback.
Missing dependency access fails the job
visibly instead of skipping validation. The release workflow
(`.github/workflows/starter-publish.yml`) runs the same gate on the exact tag
or dispatch commit before planning or publishing; see `docs/publishing.md`
for local release preparation.

A render produces an npm package for the generated CLI, named by the required
`CLI_PACKAGE_NAME` placeholder. Its version comes from the generated
`package.json.version`; local packaging needs no registry, token or publish
step. A module render packs with pnpm and a standalone render with npm; both
write the tarball to `dist/`:

```bash
# module
pnpm run build:binaries
pnpm pack --pack-destination dist

# standalone
npm run build:binaries
mkdir -p dist
npm pack --offline --pack-destination dist
```

Both release workflows locate the single `dist/*.tgz` tarball for publication.

Both modes include a tag-gated GitHub Actions workflow and installation
instructions. A standalone render places it at the generated project's root and
publishes only for a `vX.Y.Z` tag matching `package.json.version`. A module
render places it inside the module for the host to copy to its root; it uses the
explicit `MODULE_PATH` render input for its Go setup and module working
directories, runs the host workspace's pnpm and the module's Nx Go targets, and
publishes only for a `PROJECT_SLUG/vX.Y.Z` tag matching
`package.json.version`. The host supplies the registry URL and token; the
workflow fails before publication when either setting is missing.

`build:binaries` targets `linux/amd64`, `linux/arm64`, `darwin/amd64` and
`darwin/arm64` offline, embeds the package version and `CLI_REVISION` (or the
`dev` fallback), and stores the binaries in the ignored `bin/dist/`. The
tarball contains `bin/launch.mjs` plus those four binaries under `bin/dist/`.
The launcher preserves arguments and streams, forwards direct SIGINT and
SIGTERM to the running binary and waits for it, preserves its exit status
(including a cooperative cancellation exit `1`) or signal termination, and
rejects unsupported platforms. It does not manage the binary's descendants
or process groups. Generated commands receive a context through Cobra
(`cmd.Context()`) from a non-nil `cli.Run` argument that `main` cancels on
SIGINT/SIGTERM; they cooperate by observing the context and cleaning up
their own work, and cancellation or deadline failures exit `1` with the
diagnostic on stderr. Node.js is not needed for `go build` or for running the
Go binary directly.

### Default render example (module)

The `docs/render.yaml` request uses the configured default mode.
Prepare its module host first:

```bash
mkdir -p docs/workspace
pnpm exec starter-render --input docs/render.yaml
```

This creates `docs/workspace/apps/example`, without changing host root files.
`docs/render.yaml` supplies `MODULE_PATH: apps/example`, matching
`paths.target`. For an inline render, pass both explicitly:

```bash
pnpm exec starter-render --mode module --output docs/workspace \
  --target apps/example --set MODULE_PATH=apps/example
```

Add the other required placeholders in the request or with further `--set`
flags. A module render omits `.editorconfig` and inherits the host's editor
settings; a standalone render keeps its own.

Both canonical request examples remain under `docs/examples/`; only
enabled modes can actually be rendered.

The other two layouts are documented under `docs/examples/starter.*.yaml`.
These manifests are inactive and require their matching template/overlay
folders to be created or reorganized before switching; only the root
`starter.yaml` is active.
A module render does not
change the receiving workspace's package manager or lockfile.

## Standards and extensions

Shared development standards belong to `@mood481/dev-standards`, not this toolkit.
The starter may deliberately materialize a standards selection into its template
or give the generated project the dependency to manage its own selection.

Extension manifests are defined by the contract, but this renderer version does
not execute non-empty render-extension requests. Do not assume extensions,
workspace-root mutations, or starter-specific commands execute during rendering.
