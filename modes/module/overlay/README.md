# __PROJECT_NAME__

__PROJECT_DESCRIPTION__

This Go module was generated inside an existing Nx/pnpm workspace.

## Requirements

- Go 1.27 or newer.
- An Nx workspace that already resolves `nx` from its own dependencies.

The Go module vendors its dependencies, so building and testing do not need
network access or a populated module cache.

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

## Structure

- `cmd/cli/`: executable entry point.
- `internal/cli/`: command definition and tests.
- `project.json`: Nx targets for build, test and vet.
- `vendor/`: vendored Go dependencies used for offline builds.
