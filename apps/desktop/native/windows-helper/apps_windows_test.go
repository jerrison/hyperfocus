//go:build windows

package main

import (
	"strings"
	"testing"
)

func TestInstalledAppsShape(t *testing.T) {
	apps := installedApps()
	if len(apps) == 0 {
		t.Fatal("expected at least one installed app from the Start Menu or registry")
	}
	for _, app := range apps {
		if app.Name == "" || !strings.HasSuffix(app.BundleID, ".exe") {
			t.Fatalf("unexpected installed app: %+v", app)
		}
		if app.BundleID != strings.ToLower(app.BundleID) {
			t.Fatalf("bundleId should be lower-case: %+v", app)
		}
	}
}

func TestRunningAppsShape(t *testing.T) {
	apps := runningApps()
	for _, app := range apps {
		if app.Name == "" || !strings.HasSuffix(app.BundleID, ".exe") {
			t.Fatalf("unexpected running app: %+v", app)
		}
	}
}

func TestForegroundProcessDoesNotPanic(t *testing.T) {
	_ = foregroundProcess()
}
