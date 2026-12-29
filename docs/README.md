# Starter documentation

This directory contains starter-owned authoring instructions and example render
requests. Shared development standards belong to `@mood481/dev-standards`.

## Render examples

- `render.yaml`: runnable example for the configured default mode.
- `examples/render.example.yaml`: standalone reference request.
- `examples/render.module.example.yaml`: module reference request.

Both examples remain available for reference even if the starter enables only
one mode. Only enabled modes can be rendered. At creation, `render.yaml`
copies the example matching the configured `defaultMode`. Every request supplies
`PROJECT_NAME`, `PROJECT_SLUG`, `PROJECT_DESCRIPTION`, `GO_MODULE`, `CLI_NAME`
and `CLI_PACKAGE_NAME`. The package name must identify the generated CLI and
differ from the starter package, `@mood481/starter-cli-go`.

Module requests also supply `MODULE_PATH`, the module's path relative to the
receiving workspace root. It must equal `paths.target` and is independent of
`PROJECT_SLUG`. A standalone request does not supply `MODULE_PATH`.

```yaml
mode: module

paths:
  root: docs/workspace
  target: apps/example

placeholders:
  MODULE_PATH: apps/example
```

For an inline render, pass the same path with `--target` and `--set`:

```bash
pnpm exec starter-render --mode module --output docs/workspace \
  --target apps/example --set MODULE_PATH=apps/example
```

Add the other required placeholders in the request or with further `--set`
flags.

Request paths resolve from the starter root. The root `docs/render.yaml`
targets `docs/workspace/apps/example` in module mode; the standalone reference
creates `docs/rendered/`. Create the module workspace directory before rendering.

## Generated Go project

Both modes render the same Go module sources: `go.mod`, `cmd/cli`,
`internal/cli` with tests, and vendored Cobra dependencies. The generated
project builds, tests and vets with Go 1.27 or newer without downloads:

```bash
go build -o <CLI_NAME> ./cmd/cli
go test ./...
go vet ./...
```

In module mode, `project.json` adds `build`, `test` and `vet` Nx targets that run
in `{projectRoot}`. The renderer does not install workspace dependencies or
modify the receiving workspace root. A module render also omits
`.editorconfig`, so the module inherits the host workspace's editor settings; a
standalone render keeps its own `.editorconfig`.

Both modes also render an npm package for the generated CLI. Its name is
`CLI_PACKAGE_NAME`, and its version comes from the generated
`package.json.version`. `npm run build:binaries` builds offline for
`linux/amd64`, `linux/arm64`, `darwin/amd64` and `darwin/arm64`, embeds the
version and a `CLI_REVISION` value or the `dev` fallback, and writes the
binaries under the ignored `bin/dist/`. Module renders pack with
`pnpm pack --pack-destination dist`; standalone renders create `dist/` and run
`npm pack --offline --pack-destination dist`. The resulting tarball in the
ignored `dist/` contains `bin/launch.mjs` plus those four binaries in
`bin/dist/`. The launcher preserves arguments and streams, forwards direct
SIGINT and SIGTERM to the running binary and waits for it, preserves its
exit status (including a cooperative cancellation exit `1`) or signal
termination, and rejects other platforms explicitly; it does not manage the
binary's descendants or process groups. Generated commands receive a
context through Cobra (`cmd.Context()`) from the non-nil `cli.Run` argument
that `main` cancels on SIGINT/SIGTERM, cooperate by observing it and
cleaning up their own work, and report cancellation or deadline failures
as exit `1` with the diagnostic on stderr. The Go build does not require Node.js.

Both modes include a tag-gated `.github/workflows/npm-release.yml` and
installation instructions. A standalone render places the workflow at the
generated project's root and publishes only for a `vX.Y.Z` tag matching
`package.json.version`. A module render places it inside the module and
publishes only for a `PROJECT_SLUG/vX.Y.Z` tag matching `package.json.version`;
the host copies that file to its root. The module workflow uses the explicit
`MODULE_PATH` render input for its Go setup and module working directories. In
both modes, pull requests validate without credentials, and the host supplies
the registry URL and token. Local build and packaging need neither.

The starter's `package.json.files` allowlist keeps the authoring package
packable, including both release workflows. Update it when template or overlay
paths change.

## Template layouts

Dual-mode starters use the overlay layout by default: a shared `template/`
with per-mode `modes/<mode>/overlay/` directories. `--template-base common`
uses one global template; `split` generates separate `templates/` trees.
Inactive layout manifests under `docs/examples/starter.<layout>.yaml`
are reference-only and require corresponding source directories.

The starter's `package.json.files` allowlist keeps the authoring package
packable, including the module release workflow. Update it when template or
overlay paths change.
