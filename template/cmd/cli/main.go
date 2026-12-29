package main

import (
	"context"
	"os"
	"os/signal"
	"syscall"

	"__GO_MODULE__/internal/cli"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	code := cli.Run(ctx, os.Args[1:], os.Stdout, os.Stderr)
	// Restore default signal handling and release the context before
	// exiting, so command cleanup has finished before os.Exit.
	stop()
	os.Exit(code)
}
