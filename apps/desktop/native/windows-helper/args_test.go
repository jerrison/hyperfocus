package main

import (
	"reflect"
	"testing"
)

func TestParseArgs(t *testing.T) {
	parsed := parseArgs([]string{
		"shield",
		"--apps", "Slack.exe, chrome.exe ,,",
		"--allow", "Code.exe",
		"--exempt", "Custom.exe",
		"--dry-run",
	})
	if parsed.command != "shield" {
		t.Fatalf("command = %q, want shield", parsed.command)
	}
	if !reflect.DeepEqual(parsed.apps, []string{"slack.exe", "chrome.exe"}) {
		t.Fatalf("apps = %v", parsed.apps)
	}
	if !parsed.allowSpecified {
		t.Fatal("allowSpecified = false, want true")
	}
	if !reflect.DeepEqual(parsed.allow, []string{"code.exe"}) {
		t.Fatalf("allow = %v", parsed.allow)
	}
	if !reflect.DeepEqual(parsed.exempt, []string{"custom.exe"}) {
		t.Fatalf("exempt = %v", parsed.exempt)
	}
	if !parsed.dryRun {
		t.Fatal("dryRun = false, want true")
	}
}

func TestParseArgsEmptyAllowList(t *testing.T) {
	parsed := parseArgs([]string{"shield", "--apps", "slack.exe", "--allow", ""})
	if !parsed.allowSpecified {
		t.Fatal("allowSpecified = false, want true")
	}
	if len(parsed.allow) != 0 {
		t.Fatalf("allow = %v, want empty", parsed.allow)
	}
}

func TestParseArgsBlockAllAndFlags(t *testing.T) {
	parsed := parseArgs([]string{"--version"})
	if !parsed.showVersion {
		t.Fatal("showVersion = false, want true")
	}
	parsed = parseArgs([]string{"--help"})
	if !parsed.showHelp {
		t.Fatal("showHelp = false, want true")
	}
	parsed = parseArgs([]string{"watch", "--apps", "slack.exe", "--block-all"})
	if parsed.command != "watch" || !parsed.blockAll {
		t.Fatalf("parsed = %+v", parsed)
	}
}

func TestParseArgsIgnoresUnknownFlags(t *testing.T) {
	parsed := parseArgs([]string{"--unknown", "list-apps"})
	if parsed.command != "list-apps" {
		t.Fatalf("command = %q, want list-apps", parsed.command)
	}
}

func TestExemptSetIncludesSystemAppsAndOwnExe(t *testing.T) {
	set := exemptSet([]string{"Custom.exe"}, "Superfocus Clone.exe")
	for _, id := range []string{
		"superfocus.exe",
		"superfocus staging.exe",
		"superfocus clone.exe",
		"explorer.exe",
		"sffocuswatch.exe",
		"electron.exe",
		"custom.exe",
	} {
		if !set[id] {
			t.Fatalf("exempt set missing %q", id)
		}
	}
	if set["chrome.exe"] {
		t.Fatal("chrome.exe should not be exempt")
	}
}
