package cli

import (
	"fmt"
	"io"

	"github.com/spf13/cobra"
)

// Build metadata is overridden at build time, for example:
//
//	go build -ldflags "-X __GO_MODULE__/internal/cli.version=1.2.3 -X __GO_MODULE__/internal/cli.revision=abc123" ./cmd/cli
var (
	version  = "dev"
	revision = "unknown"
)

type buildInfo struct {
	version  string
	revision string
}

func (b buildInfo) String() string {
	return b.version + " (" + b.revision + ")"
}

func newVersionCommand(out io.Writer, info buildInfo) *cobra.Command {
	return &cobra.Command{
		Use:   "version",
		Short: "Print the build version and revision",
		Args:  noArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			if err := contextErr(cmd); err != nil {
				return err
			}
			return writeVersion(out, cmd.Root().Name(), info)
		},
	}
}

func writeVersion(out io.Writer, name string, info buildInfo) error {
	if _, err := fmt.Fprintln(out, name, "version", info.String()); err != nil {
		return fmt.Errorf("write version output: %w", err)
	}
	return nil
}
