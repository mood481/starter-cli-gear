package cli

import (
	"encoding/json"
	"fmt"
	"io"

	"github.com/spf13/cobra"
)

func newExampleCommand(out io.Writer) *cobra.Command {
	var jsonOutput bool

	cmd := &cobra.Command{
		Use:   "example",
		Short: "Print an example message",
		Args:  noArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			if err := contextErr(cmd); err != nil {
				return err
			}
			if jsonOutput {
				if err := json.NewEncoder(out).Encode(exampleMessage{Message: "hello"}); err != nil {
					return fmt.Errorf("write example output: %w", err)
				}
				return nil
			}
			if _, err := fmt.Fprintln(out, "hello"); err != nil {
				return fmt.Errorf("write example output: %w", err)
			}
			return nil
		},
	}
	cmd.Flags().BoolVar(&jsonOutput, "json", false, "print the example as JSON")
	return cmd
}

type exampleMessage struct {
	Message string `json:"message"`
}
