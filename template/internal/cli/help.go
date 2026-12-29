package cli

import (
	"fmt"

	"github.com/spf13/cobra"
)

func newHelpCommand(root *cobra.Command) *cobra.Command {
	cmd := &cobra.Command{
		Use:   "help [command]",
		Short: "Help about any command",
		Args: func(_ *cobra.Command, args []string) error {
			target, rest, err := root.Find(args)
			if err != nil {
				return &usageError{err: err}
			}
			if len(rest) == 0 {
				return nil
			}
			if target == root {
				return &usageError{err: fmt.Errorf("unknown help topic %q", rest[0])}
			}
			return &usageError{err: fmt.Errorf("unexpected argument %q for %q", rest[0], target.CommandPath())}
		},
		RunE: func(cmd *cobra.Command, args []string) error {
			if err := contextErr(cmd); err != nil {
				return err
			}
			target, _, err := root.Find(args)
			if err != nil {
				return &usageError{err: err}
			}
			if target == nil {
				target = root
			}
			target.InitDefaultHelpFlag()
			target.InitDefaultVersionFlag()
			return target.Help()
		},
	}
	return cmd
}
