// Package cli defines the command-line interface of the generated program.
package cli

import (
	"errors"
	"fmt"
	"io"

	"github.com/spf13/cobra"
)

// Run executes the CLI with explicit arguments and writers, returning the
// process exit code. The main function is the only caller of os.Exit.
func Run(args []string, out, errOut io.Writer) int {
	return run(args, out, errOut, buildInfo{version: version, revision: revision})
}

func run(args []string, out, errOut io.Writer, info buildInfo) int {
	if args == nil {
		args = []string{}
	}

	output := &writeRecorder{writer: out}
	cmd := newRootCommand(output, info)
	cmd.SetErr(errOut)
	cmd.SetArgs(args)

	err := cmd.Execute()
	if err == nil && output.err != nil {
		err = fmt.Errorf("write command output: %w", output.err)
	}
	if err == nil {
		return 0
	}

	_, _ = fmt.Fprintf(errOut, "Error: %v\n", err)
	var usage *usageError
	if errors.As(err, &usage) {
		return 2
	}
	return 1
}

func newRootCommand(out io.Writer, info buildInfo) *cobra.Command {
	showVersion := false

	cmd := &cobra.Command{
		Use:           "__CLI_NAME__",
		Short:         "Command-line interface for __PROJECT_NAME__",
		SilenceErrors: true,
		SilenceUsage:  true,
		Args: func(cmd *cobra.Command, args []string) error {
			if len(args) > 0 {
				return &usageError{err: fmt.Errorf("unknown command %q for %q", args[0], cmd.CommandPath())}
			}
			return nil
		},
		RunE: func(cmd *cobra.Command, _ []string) error {
			if showVersion {
				return writeVersion(out, cmd.Root().Name(), info)
			}
			if _, err := fmt.Fprintln(out, "__CLI_NAME__"); err != nil {
				return fmt.Errorf("write command output: %w", err)
			}
			return nil
		},
		CompletionOptions: cobra.CompletionOptions{DisableDefaultCmd: true},
	}
	cmd.Flags().BoolVar(&showVersion, "version", false, "print the version and revision")
	cmd.SetOut(out)
	cmd.SetFlagErrorFunc(func(_ *cobra.Command, err error) error {
		return &usageError{err: err}
	})
	cmd.AddCommand(newVersionCommand(out, info), newExampleCommand(out), newCompletionCommand(out))
	cmd.SetHelpCommand(newHelpCommand(cmd))
	return cmd
}

func noArgs(_ *cobra.Command, args []string) error {
	if len(args) > 0 {
		return &usageError{err: fmt.Errorf("unexpected argument %q", args[0])}
	}
	return nil
}

// writeRecorder remembers the first write failure so that output Cobra does
// not report as an error, such as help text, still produces an execution
// error instead of a silent success.
type writeRecorder struct {
	writer io.Writer
	err    error
}

func (r *writeRecorder) Write(p []byte) (int, error) {
	n, err := r.writer.Write(p)
	if err != nil && r.err == nil {
		r.err = err
	}
	return n, err
}

// usageError marks command-line misuse, which exits with status 2.
type usageError struct {
	err error
}

func (e *usageError) Error() string {
	return e.err.Error()
}
