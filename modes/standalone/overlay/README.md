# __PROJECT_NAME__

__PROJECT_DESCRIPTION__

This Go CLI is generated as a standalone project at its repository root.

## Requirements

- Go 1.27 or newer.
- Node.js 20 or newer only for the npm launcher and packaging commands.

The Go module vendors its dependencies, so building, testing and packaging do
not need network access or a populated module cache.

## Commands

```bash
go build -o __CLI_NAME__ ./cmd/cli
go test ./...
go vet ./...
```

Run the built command directly:

```bash
./__CLI_NAME__
./__CLI_NAME__ --help
./__CLI_NAME__ version
./__CLI_NAME__ example
./__CLI_NAME__ example --json
./__CLI_NAME__ completion bash
```

`example` prints `hello` in text mode or `{"message":"hello"}` with `--json`.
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
./__CLI_NAME__ --version
```

## Local npm package

The package name is `__CLI_PACKAGE_NAME__`. It is installed from a local
tarball by default; no registry, token or publish step is needed for local use.
The package contains only the launcher and prebuilt native binaries, not the Go
sources.

Build the four binaries offline and create the tarball:

```bash
npm run build:binaries
mkdir -p dist
npm pack --offline --pack-destination dist
npm install ./dist/<tarball-created-above>.tgz
```

Run these packaging commands in the generated project root. The tarball is
written to `dist/`. An installed tarball already contains the launcher and
prebuilt binaries.

`build:binaries` reads the package version from `package.json` and embeds it, so
update `package.json.version` to change the reported CLI version. It embeds
`CLI_REVISION` when set and otherwise the development fallback `dev`; neither a
Git tag nor a checkout is required. The build targets are `linux/amd64`,
`linux/arm64`, `darwin/amd64` and `darwin/arm64`, stored under the ignored
`bin/dist/` as `__CLI_NAME__-<os>-<arch>`.

`bin/launch.mjs` selects the current platform and architecture from `bin/dist/`,
forwards all arguments and streams, forwards direct SIGINT and SIGTERM to
the running binary and waits for it, preserves its exit status (including a
cooperative cancellation exit `1`) or its actual signal termination, and
reports a clear error for any other target or a spawn failure. The launcher
does not manage the binary's own descendants or process groups; commands
remain responsible for work they start. Installed commands need Node.js;
`go build -o __CLI_NAME__ ./cmd/cli` and the built binary still work without
Node.js.

## GitHub Actions npm release

The project includes `.github/workflows/npm-release.yml` at its root. The
workflow runs directly from this project; it does not need Nx or authoring
repository tooling.

Pull requests run the Go checks, launcher tests, binary build and offline
packaging without credentials or publication. Publication runs only for a tag
named `vX.Y.Z` whose `X.Y.Z` exactly matches `package.json.version`; other tags
do not publish. Create that tag on the commit that contains the intended
package version. In the repository, configure:

- Repository variable `NPM_REGISTRY_URL`: the npm registry endpoint that
  receives the package.
- Repository secret `NPM_TOKEN`: a token with permission to publish
  `__CLI_PACKAGE_NAME__` to that registry.

Authentication is passed only to the final publication step. The workflow
fails before publication when either setting is missing. No registry URL or
token is stored in this project.

Check the release guard and package locally before tagging:

```bash
npm test
npm run build:binaries
mkdir -p dist
npm pack --offline --pack-destination dist
npm run release:check -- v0.1.0
```

Replace `0.1.0` with the current `package.json.version`. Actual publication is
performed by this project's workflow and is outside the starter.

## Project identity

- Name: `__PROJECT_NAME__`
- Slug: `__PROJECT_SLUG__`
- Go module: `__GO_MODULE__`
- Executable: `__CLI_NAME__`

## Structure

- `cmd/cli/`: executable entry point.
- `internal/cli/`: command definition and tests.
- `vendor/`: vendored Go dependencies used for offline builds.
- `.editorconfig`: editor configuration owned by this standalone project.
- `package.json`: local npm package name, version, launcher mapping and files.
- `bin/launch.mjs`: platform launcher; native binaries are generated in `bin/dist/`.
- `scripts/build-binaries.mjs`: offline four-target build with embedded metadata.
- `scripts/check-release-tag.mjs`: guard for the `vX.Y.Z` release tag and package version.
- `.github/workflows/npm-release.yml`: pull request validation and tag-gated npm publication.
- `test/launcher.test.mjs`: launcher target resolution tests.

## Further documentation

Add project-specific documentation under `docs/` as the project grows.
