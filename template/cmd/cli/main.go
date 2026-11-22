package main

import (
	"os"

	"__GO_MODULE__/internal/cli"
)

func main() {
	os.Exit(cli.Run(os.Args[1:], os.Stdout, os.Stderr))
}
