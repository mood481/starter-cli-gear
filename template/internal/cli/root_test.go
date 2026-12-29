package cli

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/spf13/cobra"
)

var testBuild = buildInfo{version: "1.2.3", revision: "abc123"}

func runCLI(args ...string) (int, string, string) {
	return runCLIContext(context.Background(), args...)
}

func runCLIContext(ctx context.Context, args ...string) (int, string, string) {
	var out, errOut bytes.Buffer
	code := run(ctx, args, &out, &errOut, testBuild)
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
			code := run(context.Background(), args, failingWriter{}, &errOut, testBuild)
			if code != 1 {
				t.Fatalf("exit code = %d, want 1", code)
			}
			if !strings.Contains(errOut.String(), "write failed") {
				t.Errorf("stderr = %q, want it to contain the write failure", errOut.String())
			}
		})
	}
}

func TestRunRequiresNonNilContext(t *testing.T) {
	var out, errOut bytes.Buffer
	code := Run(nil, []string{"example"}, &out, &errOut)
	if code != 1 {
		t.Fatalf("exit code = %d, want 1", code)
	}
	if got := out.String(); got != "" {
		t.Errorf("stdout = %q, want empty", got)
	}
	if !strings.Contains(errOut.String(), "context must not be nil") {
		t.Errorf("stderr = %q, want a nil-context diagnostic", errOut.String())
	}
}

// TestCancelledContextIsExecutionFailure proves the caller's context reaches
// commands through cmd.Context(): a context cancelled before the command
// starts stops it before any output, for both cancellation and deadlines,
// with the diagnostic on stderr only.
func TestCancelledContextIsExecutionFailure(t *testing.T) {
	cancelled, cancel := context.WithCancel(context.Background())
	cancel()
	expired, cancelExpired := context.WithDeadline(context.Background(), time.Now().Add(-time.Hour))
	defer cancelExpired()

	tests := []struct {
		name    string
		ctx     context.Context
		args    []string
		wantErr string
	}{
		{name: "canceled example", ctx: cancelled, args: []string{"example"}, wantErr: "context canceled"},
		{name: "canceled example json", ctx: cancelled, args: []string{"example", "--json"}, wantErr: "context canceled"},
		{name: "canceled version", ctx: cancelled, args: []string{"version"}, wantErr: "context canceled"},
		{name: "canceled help flag", ctx: cancelled, args: []string{"--help"}, wantErr: "context canceled"},
		{name: "deadline example", ctx: expired, args: []string{"example"}, wantErr: "context deadline exceeded"},
		{name: "deadline example json", ctx: expired, args: []string{"example", "--json"}, wantErr: "context deadline exceeded"},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			code, stdout, stderr := runCLIContext(test.ctx, test.args...)
			if code != 1 {
				t.Fatalf("exit code = %d, want 1", code)
			}
			if stdout != "" {
				t.Errorf("stdout = %q, want empty so diagnostics stay off structured output", stdout)
			}
			if !strings.Contains(stderr, test.wantErr) {
				t.Errorf("stderr = %q, want it to contain %q", stderr, test.wantErr)
			}
		})
	}
}

// cancelOnWriteWriter cancels the context during the first write, simulating
// cancellation arriving while a command is producing output.
type cancelOnWriteWriter struct {
	bytes.Buffer
	cancel context.CancelFunc
}

func (w *cancelOnWriteWriter) Write(p []byte) (int, error) {
	n, err := w.Buffer.Write(p)
	w.cancel()
	return n, err
}

// TestCancellationDuringCommandIsNotSuccess proves cancellation detected by
// the executor after a command returns is classified as an execution
// failure, never as success, even when the command itself returned nil.
func TestCancellationDuringCommandIsNotSuccess(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	out := &cancelOnWriteWriter{cancel: cancel}
	var errOut bytes.Buffer
	code := run(ctx, []string{"example", "--json"}, out, &errOut, testBuild)
	if code != 1 {
		t.Fatalf("exit code = %d, want 1", code)
	}
	if !strings.Contains(errOut.String(), "context canceled") {
		t.Errorf("stderr = %q, want it to contain %q", errOut.String(), "context canceled")
	}
}

// TestCooperativeCancellationRunsCleanup runs a command that waits on
// cmd.Context().Done() — the pattern downstream commands follow — cancels
// the caller's context once the command signals readiness, and verifies the
// command's deferred cleanup ran and the executor reported failure.
func TestCooperativeCancellationRunsCleanup(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()

	ready := make(chan struct{})
	var cleaned atomic.Bool
	cmd := &cobra.Command{
		Use:  "wait",
		Args: noArgs,
		RunE: func(cmd *cobra.Command, _ []string) error {
			close(ready)
			defer cleaned.Store(true)
			<-cmd.Context().Done()
			return cmd.Context().Err()
		},
	}
	cmd.SetArgs([]string{})

	var out bytes.Buffer
	var errOut bytes.Buffer
	done := make(chan int, 1)
	go func() {
		done <- execute(ctx, cmd, &writeRecorder{writer: &out}, &errOut)
	}()

	select {
	case <-ready:
	case <-time.After(5 * time.Second):
		t.Fatal("command did not signal readiness")
	}
	cancel()

	select {
	case code := <-done:
		if code != 1 {
			t.Fatalf("exit code = %d, want 1", code)
		}
	case <-time.After(5 * time.Second):
		t.Fatal("command did not return after cancellation")
	}
	if !cleaned.Load() {
		t.Error("command cleanup did not run after cancellation")
	}
	if got := out.String(); got != "" {
		t.Errorf("stdout = %q, want empty", got)
	}
	if !strings.Contains(errOut.String(), "context canceled") {
		t.Errorf("stderr = %q, want it to contain %q", errOut.String(), "context canceled")
	}
}

func TestVersionWriteFailureKeepsStdoutClean(t *testing.T) {
	var out failingOnceWriter
	var errOut bytes.Buffer
	code := run(context.Background(), []string{"--version"}, &out, &errOut, testBuild)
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
