package cli

import (
	"bytes"
	"strings"
	"testing"
)

func TestRootCommandHelp(t *testing.T) {
	var out bytes.Buffer
	cmd := NewRootCommand(&out)
	cmd.SetOut(&out)
	cmd.SetArgs([]string{"--help"})

	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute --help: %v", err)
	}

	output := out.String()
	for _, want := range []string{"__CLI_NAME__", "Command-line interface for __PROJECT_NAME__"} {
		if !strings.Contains(output, want) {
			t.Errorf("help output %q does not contain %q", output, want)
		}
	}
}

func TestRootCommandRun(t *testing.T) {
	var out bytes.Buffer
	cmd := NewRootCommand(&out)
	cmd.SetArgs([]string{})

	if err := cmd.Execute(); err != nil {
		t.Fatalf("execute root command: %v", err)
	}

	if got, want := strings.TrimSpace(out.String()), "__CLI_NAME__"; got != want {
		t.Errorf("root output = %q, want %q", got, want)
	}
}
