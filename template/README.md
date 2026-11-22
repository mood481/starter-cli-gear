# __PROJECT_NAME__

__PROJECT_DESCRIPTION__

## Requirements

- Go 1.27 or newer.

The Go module vendors its dependencies, so building and testing do not need
network access or a populated module cache.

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

Set the build version and revision with linker flags:

```bash
go build -ldflags "-X __GO_MODULE__/internal/cli.version=1.2.3 -X __GO_MODULE__/internal/cli.revision=abc123" -o __CLI_NAME__ ./cmd/cli
./__CLI_NAME__ --version
```

## Project identity

- Name: `__PROJECT_NAME__`
- Slug: `__PROJECT_SLUG__`
- Go module: `__GO_MODULE__`
- Executable: `__CLI_NAME__`

## Structure

- `cmd/cli/`: executable entry point.
- `internal/cli/`: command definition and tests.
- `vendor/`: vendored Go dependencies used for offline builds.

## Further documentation

Add project-specific documentation under `docs/` as the project grows.
