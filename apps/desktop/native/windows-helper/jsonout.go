package main

import (
	"encoding/json"
	"fmt"
	"os"
)

type installedApp struct {
	Name     string `json:"name"`
	BundleID string `json:"bundleId"`
	Icon     string `json:"icon,omitempty"`
}

type runningApp struct {
	BundleID string `json:"bundleId"`
	Name     string `json:"name"`
}

type shieldTarget struct {
	BundleID string `json:"bundleId"`
	Name     string `json:"name"`
}

type shieldDryRun struct {
	DryRun   bool           `json:"dryRun"`
	Apps     []string       `json:"apps"`
	Allow    []string       `json:"allow"`
	BlockAll bool           `json:"blockAll"`
	Targets  []shieldTarget `json:"targets"`
}

type blockedEvent struct {
	Blocked string `json:"blocked"`
	Name    string `json:"name,omitempty"`
	Reason  string `json:"reason,omitempty"`
}

type watchEvent struct {
	Front *string `json:"front"`
	Name  string  `json:"name,omitempty"`
}

type watchDryRun struct {
	DryRun bool    `json:"dryRun"`
	Front  *string `json:"front"`
	Name   string  `json:"name,omitempty"`
}

func emitJSON(value any) {
	data, err := json.Marshal(value)
	if err != nil {
		return
	}
	os.Stdout.Write(append(data, '\n'))
}

func stdoutLine(text string) {
	fmt.Fprintln(os.Stdout, text)
}

func fail(message string, code int) {
	fmt.Fprintln(os.Stderr, "sffocuswatch: "+message)
	os.Exit(code)
}
