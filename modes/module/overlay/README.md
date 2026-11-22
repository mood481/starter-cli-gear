# __PROJECT_NAME__

__PROJECT_DESCRIPTION__

This Go module was generated inside an existing Nx/pnpm workspace.

## Requirements

- Go 1.27 or newer.
- An Nx workspace that already resolves `nx` from its own dependencies.
- Node.js 20 or newer only for the npm launcher and packaging commands.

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

Set the build version and revision with linker flags:

```bash
go build -ldflags "-X __GO_MODULE__/internal/cli.version=1.2.3 -X __GO_MODULE__/internal/cli.revision=abc123" -o __CLI_NAME__ ./cmd/cli
```

## Local npm package

This module is also a private npm package named `__CLI_PACKAGE_NAME__`. Build
the supported native binaries and pack it locally, without a registry:

```bash
npm run build:binaries
npm pack --offline
npm install ./<tarball-created-above>
```

Run these packaging commands in the generated module. An installed tarball
already contains the launcher and prebuilt binaries.

The version comes from `package.json.version`. The revision comes from
`CLI_REVISION` when set, otherwise `dev`; no tag or Git checkout is required.
The launcher `bin/launch.mjs` selects `linux/amd64`, `linux/arm64`,
`darwin/amd64` or `darwin/arm64` and preserves arguments, streams and exit
status. The Go build and the generated executable still work without Node.js.

## Structure

- `cmd/cli/`: executable entry point.
- `internal/cli/`: command definition and tests.
- `project.json`: Nx targets for build, test and vet.
- `vendor/`: vendored Go dependencies used for offline builds.
- `package.json`: local npm package name, version, launcher mapping and files.
- `bin/launch.mjs`: platform launcher; native binaries are generated beside it.
- `scripts/build-binaries.mjs`: offline four-target build with embedded metadata.
- `test/launcher.test.mjs`: launcher target resolution tests.
