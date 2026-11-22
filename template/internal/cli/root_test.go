package cli

import (
	"bytes"
	"encoding/json"
	"errors"
	"strings"
	"testing"
)

var testBuild = buildInfo{version: "1.2.3", revision: "abc123"}

func runCLI(args ...string) (int, string, string) {
	var out, errOut bytes.Buffer
	code := run(args, &out, &errOut, testBuild)
	return code, out.String(), errOut.String()
}

func TestRootCommandHelp(t *testing.T) {
	code, stdout, stderr := runCLI("--help")
	if code != 0 {
		t.Fatalf("exit code = %d, want 0", code)
	}
	if stderr != "" {
		t.Errorf("stderr = %q, want empty", stderr)
	}
	for _, want := range []string{
		"__CLI_NAME__",
		"Command-line interface for __PROJECT_NAME__",
		"completion",
		"example",
		"version",
	} {
		if !strings.Contains(stdout, want) {
			t.Errorf("help output %q does not contain %q", stdout, want)
		}
	}
}

func TestHelpCommand(t *testing.T) {
	tests := []struct {
		name string
		args []string
		want string
	}{
		{name: "root", args: []string{"help"}, want: "__CLI_NAME__"},
		{name: "subcommand", args: []string{"help", "example"}, want: "Print an example message"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			code, stdout, stderr := runCLI(test.args...)
			if code != 0 {
				t.Fatalf("exit code = %d, want 0", code)
			}
			if stderr != "" {
				t.Errorf("stderr = %q, want empty", stderr)
			}
			if !strings.Contains(stdout, test.want) {
				t.Errorf("stdout = %q, want it to contain %q", stdout, test.want)
			}
		})
	}
}

func TestRootCommandRun(t *testing.T) {
	code, stdout, stderr := runCLI()
	if code != 0 {
		t.Fatalf("exit code = %d, want 0", code)
	}
	if stderr != "" {
		t.Errorf("stderr = %q, want empty", stderr)
	}
	if want := "__CLI_NAME__\n"; stdout != want {
		t.Errorf("stdout = %q, want %q", stdout, want)
	}
}

func TestVersionOutput(t *testing.T) {
	for _, args := range [][]string{{"--version"}, {"version"}} {
		t.Run(strings.Join(args, "_"), func(t *testing.T) {
			code, stdout, stderr := runCLI(args...)
			if code != 0 {
				t.Fatalf("exit code = %d, want 0", code)
			}
			if stderr != "" {
				t.Errorf("stderr = %q, want empty", stderr)
			}
			for _, want := range []string{"1.2.3", "abc123"} {
				if !strings.Contains(stdout, want) {
					t.Errorf("stdout = %q, want it to contain %q", stdout, want)
				}
			}
		})
	}
}

func TestExampleOutput(t *testing.T) {
	tests := []struct {
		name string
		args []string
		want string
	}{
		{name: "text", args: []string{"example"}, want: "hello\n"},
		{name: "json", args: []string{"example", "--json"}, want: "{\"message\":\"hello\"}\n"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			code, stdout, stderr := runCLI(test.args...)
			if code != 0 {
				t.Fatalf("exit code = %d, want 0", code)
			}
			if stderr != "" {
				t.Errorf("stderr = %q, want empty", stderr)
			}
			if stdout != test.want {
				t.Errorf("stdout = %q, want %q", stdout, test.want)
			}
		})
	}
}

func TestExampleJSONIsParseable(t *testing.T) {
	_, stdout, _ := runCLI("example", "--json")

	var payload struct {
		Message string `json:"message"`
	}
	if err := json.Unmarshal([]byte(stdout), &payload); err != nil {
		t.Fatalf("parse JSON output %q: %v", stdout, err)
	}
	if payload.Message != "hello" {
		t.Errorf("message = %q, want %q", payload.Message, "hello")
	}
}

func TestCompletionOutput(t *testing.T) {
	for _, shell := range completionShells {
		t.Run(shell, func(t *testing.T) {
			code, stdout, stderr := runCLI("completion", shell)
			if code != 0 {
				t.Fatalf("exit code = %d, want 0", code)
			}
			if stderr != "" {
				t.Errorf("stderr = %q, want empty", stderr)
			}
			if !strings.Contains(stdout, "__CLI_NAME__") {
				t.Errorf("completion output does not mention the command name")
			}
		})
	}
}

func TestUsageErrors(t *testing.T) {
	tests := [][]string{
		{"--unknown"},
		{"unknown"},
		{"example", "--unknown"},
		{"example", "extra"},
		{"--json"},
		{"completion"},
		{"completion", "tcsh"},
		{"version", "extra"},
		{"help", "does-not-exist"},
		{"help", "example", "extra"},
	}
	for _, args := range tests {
		t.Run(strings.Join(args, "_"), func(t *testing.T) {
			code, stdout, stderr := runCLI(args...)
			if code != 2 {
				t.Fatalf("exit code = %d, want 2", code)
			}
			if stdout != "" {
				t.Errorf("stdout = %q, want empty", stdout)
			}
			if stderr == "" {
				t.Error("stderr is empty, want a diagnostic")
			}
		})
	}
}

type failingWriter struct{}

func (failingWriter) Write([]byte) (int, error) {
	return 0, errors.New("write failed")
}

// failingOnceWriter fails its first write and records later writes, matching a
// partial output failure where diagnostics could leak into stdout.
type failingOnceWriter struct {
	bytes.Buffer
	failed bool
}

func (w *failingOnceWriter) Write(p []byte) (int, error) {
	if !w.failed {
		w.failed = true
		return 0, errors.New("write failed")
	}
	return w.Buffer.Write(p)
}

func TestWriteFailureIsExecutionError(t *testing.T) {
	tests := [][]string{
		{},
		{"--version"},
		{"version"},
		{"example"},
		{"example", "--json"},
		{"--help"},
		{"example", "--help"},
		{"help"},
	}
	for _, args := range tests {
		t.Run(strings.Join(args, "_"), func(t *testing.T) {
			var errOut bytes.Buffer
			code := run(args, failingWriter{}, &errOut, testBuild)
			if code != 1 {
				t.Fatalf("exit code = %d, want 1", code)
			}
			if !strings.Contains(errOut.String(), "write failed") {
				t.Errorf("stderr = %q, want it to contain the write failure", errOut.String())
			}
		})
	}
}

func TestVersionWriteFailureKeepsStdoutClean(t *testing.T) {
	var out failingOnceWriter
	var errOut bytes.Buffer
	code := run([]string{"--version"}, &out, &errOut, testBuild)
	if code != 1 {
		t.Fatalf("exit code = %d, want 1", code)
	}
	if got := out.String(); got != "" {
		t.Errorf("stdout = %q, want empty", got)
	}
	if !strings.Contains(errOut.String(), "write failed") {
		t.Errorf("stderr = %q, want it to contain the write failure", errOut.String())
	}
}
