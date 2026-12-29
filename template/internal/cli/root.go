// Package cli defines the command-line interface of the generated program.
package cli

import (
	"context"
	"errors"
	"fmt"
	"io"

	"github.com/spf13/cobra"
)

// Run executes the CLI with an explicit context, arguments and writers,
// returning the process exit code. The context must not be nil; commands
// receive it through cmd.Context() and cooperate with its cancellation, for
// example by abandoning downstream work and cleaning up after themselves.
// The main function is the only caller of os.Exit.
func Run(ctx context.Context, args []string, out, errOut io.Writer) int {
	return run(ctx, args, out, errOut, buildInfo{version: version, revision: revision})
}

func run(ctx context.Context, args []string, out, errOut io.Writer, info buildInfo) int {
	if ctx == nil {
		if errOut != nil {
			_, _ = fmt.Fprintf(errOut, "Error: context must not be nil\n")
		}
		return 1
	}
	if args == nil {
		args = []string{}
	}

	output := &writeRecorder{writer: out}
	cmd := newRootCommand(output, info)
	cmd.SetErr(errOut)
	cmd.SetArgs(args)

	return execute(ctx, cmd, output, errOut)
}

// execute runs cmd with ctx propagated through Cobra, then maps the outcome
// to an exit code: success is 0, invalid usage is 2, and every other failure
// — including context cancellation and deadline expiry — is 1 with a
// diagnostic on errOut. Cancellation detected after a command returns is
// never reported as success.
func execute(ctx context.Context, cmd *cobra.Command, output *writeRecorder, errOut io.Writer) int {
	if err := ctx.Err(); err != nil {
		if errOut != nil {
			_, _ = fmt.Fprintf(errOut, "Error: %v\n", err)
		}
		return 1
	}
	err := cmd.ExecuteContext(ctx)
	if err == nil && output.err != nil {
		err = fmt.Errorf("write command output: %w", output.err)
	}
	if err == nil && ctx.Err() != nil {
		err = ctx.Err()
	}
	if err == nil {
		return 0
	}

	if errOut != nil {
		_, _ = fmt.Fprintf(errOut, "Error: %v\n", err)
	}
	var usage *usageError
	if errors.As(err, &usage) {
		return 2
	}
	return 1
}

// contextErr reports the cancellation state of the context Cobra propagated
// to a running command, so commands can stop downstream work cooperatively
// instead of producing output or side effects after cancellation.
func contextErr(cmd *cobra.Command) error {
	if ctx := cmd.Context(); ctx != nil {
		return ctx.Err()
	}
	return nil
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
			if err := contextErr(cmd); err != nil {
				return err
			}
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
