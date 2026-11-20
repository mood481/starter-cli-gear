// Package cli defines the command-line interface of the generated program.
package cli

import (
	"fmt"
	"io"

	"github.com/spf13/cobra"
)

// Execute runs the root command with separate output and error writers.
func Execute(out, errOut io.Writer) error {
	cmd := NewRootCommand(out)
	cmd.SetOut(out)
	cmd.SetErr(errOut)
	return cmd.Execute()
}

// NewRootCommand builds the root command for the generated CLI.
func NewRootCommand(out io.Writer) *cobra.Command {
	return &cobra.Command{
		Use:   "__CLI_NAME__",
		Short: "Command-line interface for __PROJECT_NAME__",
		RunE: func(_ *cobra.Command, _ []string) error {
			if _, err := fmt.Fprintln(out, "__CLI_NAME__"); err != nil {
				return fmt.Errorf("write command output: %w", err)
			}
			return nil
		},
	}
}
