# __PROJECT_NAME__

__PROJECT_DESCRIPTION__

This Go module was generated inside an existing Nx/pnpm workspace.

The module renders no `.editorconfig`; it inherits the receiving workspace's
editor configuration. A standalone render keeps its own `.editorconfig`.

## Requirements

- Go 1.27 or newer.
- An Nx workspace that already resolves `nx` from its own dependencies.
- Node.js 24 or newer and the workspace's pnpm for the launcher and packaging
  commands. The release workflow sets up Node.js 24 so that the declared pnpm
  version can run.

The Go module vendors its dependencies, so building, testing and packaging do
not need network access or a populated module cache.

## Project identity

- Name: `__PROJECT_NAME__`
- Slug: `__PROJECT_SLUG__`
- Go module: `__GO_MODULE__`
- Executable: `__CLI_NAME__`

## Nx targets

The module defines `build`, `test` and `vet` targets. Each target runs in
`{projectRoot}` and writes only inside this module directory.

```bash
pnpm exec nx run __PROJECT_SLUG__:build
pnpm exec nx run __PROJECT_SLUG__:test
pnpm exec nx run __PROJECT_SLUG__:vet
```

The same checks can run directly from this directory:

```bash
go build -o __CLI_NAME__ ./cmd/cli
go test ./...
go vet ./...
```

Run the built command with `./__CLI_NAME__ --help`. The CLI also provides
`version`, `example` (text or `--json`) and `completion <shell>` commands.
Success exits `0`, invalid usage exits `2`, and execution failures exit `1`;
diagnostics are written to stderr.

Commands receive a context through Cobra (`cmd.Context()`). `cli.Run`
requires a non-nil context, and `main` supplies one canceled by SIGINT or
SIGTERM before passing it to `cli.Run`, so the entry point, cancellation
cleanup and signal-handling restoration finish before `os.Exit`. New
commands should cooperate with that context: observe
`cmd.Context().Done()` or `cmd.Context().Err()`, pass the context to
downstream work, and clean up their own resources and descendants before
returning. Cancellation and deadline failures return the context error,
exit `1` with a diagnostic on stderr, and are never reported as success;
diagnostics stay out of structured stdout. Do not store the context in a
struct.

Set the build version and revision with linker flags:

```bash
go build -ldflags "-X __GO_MODULE__/internal/cli.version=1.2.3 -X __GO_MODULE__/internal/cli.revision=abc123" -o __CLI_NAME__ ./cmd/cli
```

## npm package

This module is also an npm package named `__CLI_PACKAGE_NAME__`. It is the
generated CLI package, not the starter package `@mood481/starter-cli-go`.
Build the supported native binaries and pack it locally, without a registry:

```bash
pnpm run build:binaries
pnpm pack --pack-destination dist
pnpm add ./dist/<tarball-created-above>.tgz
```

Run these packaging commands in the generated module. The tarball is written to
`dist/`. An installed tarball already contains the launcher and prebuilt
binaries.

The version comes from `package.json.version`. The revision comes from
`CLI_REVISION` when set, otherwise `dev`; no tag or Git checkout is required.
The four target binaries are written to the ignored `bin/dist/`. The launcher
`bin/launch.mjs` selects `linux/amd64`, `linux/arm64`, `darwin/amd64` or
`darwin/arm64` from there, preserves arguments and streams, forwards direct
SIGINT and SIGTERM to the running binary and waits for it, and preserves its
exit status (including a cooperative cancellation exit `1`) or its actual
signal termination; spawn failures are reported without hanging. The launcher
does not manage the binary's own descendants or process groups; commands
remain responsible for work they start. The Go build and the generated
executable still work without Node.js.

## GitHub Actions npm release

The module includes `.github/workflows/npm-release.yml`. Copy that file to the
host repository's `.github/workflows/npm-release.yml`; installation is manual,
and rendering never changes host-root files.

The copied workflow uses `MODULE_PATH` to locate this module. The render sets
it to the explicit module path, `__MODULE_PATH__`, relative to the host root;
keep that value aligned with the module's actual location when copying the
workflow.

Supply the same path when rendering. In a render request, keep `MODULE_PATH`
equal to `paths.target`:

```yaml
mode: module
paths:
  root: <host-root>
  target: __MODULE_PATH__
placeholders:
  MODULE_PATH: __MODULE_PATH__
```

For an inline render, pass the same path with `--target` and `--set`:

```bash
starter-render --mode module --output <host-root> --target __MODULE_PATH__ \
  --set MODULE_PATH=__MODULE_PATH__
```

Add the remaining required placeholders in the request or with further `--set`
flags. A standalone render does not require `MODULE_PATH`.

The workflow installs pnpm from the host workspace's declared
`package.json.packageManager` version and installs the workspace's locked
dependencies. It then runs the module's `build`, `test` and `vet` targets
through Nx from the workspace root, followed by the launcher tests, binary
build and package pack through pnpm in the module directory. Pull requests run
those checks without credentials or publication. Publication runs only for a
tag named `__PROJECT_SLUG__/vX.Y.Z` whose `X.Y.Z` exactly matches
`package.json.version`; other tags do not publish. Create that tag on the host
commit that contains the intended module version. In the host repository,
configure:

- Repository variable `NPM_REGISTRY_URL`: the npm registry endpoint that
  receives the package.
- Repository secret `NPM_TOKEN`: a token with permission to publish
  `__CLI_PACKAGE_NAME__` to that registry.

Authentication is passed only to the final publication step, which publishes
with pnpm. The workflow fails before publication when either setting is
missing. No registry URL or token is stored in this module.

Check the release guard and package locally before tagging:

```bash
pnpm test
pnpm run build:binaries
pnpm pack --pack-destination dist
pnpm run release:check __PROJECT_SLUG__/v0.1.0
```

Replace `0.1.0` with the current `package.json.version`. Actual publication is
performed by the host repository's workflow and is outside this starter.

## Structure

- `cmd/cli/`: executable entry point.
- `internal/cli/`: command definition and tests.
- `project.json`: Nx targets for build, test and vet.
- `vendor/`: vendored Go dependencies used for offline builds.
- `package.json`: local npm package name, version, launcher mapping and files.
- `bin/launch.mjs`: platform launcher; native binaries are generated in `bin/dist/`.
- `scripts/build-binaries.mjs`: offline four-target build with embedded metadata.
- `scripts/check-release-tag.mjs`: guard for the module's release tag and version.
- `.github/workflows/npm-release.yml`: workflow to copy into the host root.
- `test/launcher.test.mjs`: launcher target resolution tests.
