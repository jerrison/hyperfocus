package main

import (
	"encoding/json"
	"reflect"
	"testing"
)

func TestShouldBlockListedAppsCaseInsensitive(t *testing.T) {
	policy := newBlockPolicy(parseArgs([]string{"shield", "--apps", "Slack.exe,chrome.exe"}), "sffocuswatch.exe")
	if !policy.shouldBlock("slack.exe") {
		t.Fatal("slack.exe should be blocked")
	}
	if !policy.shouldBlock("CHROME.EXE") {
		t.Fatal("CHROME.EXE should be blocked")
	}
	if policy.shouldBlock("notepad.exe") {
		t.Fatal("notepad.exe should not be blocked")
	}
	if policy.shouldBlock("") {
		t.Fatal("empty id should not be blocked")
	}
}

func TestShouldBlockNeverBlocksExemptApps(t *testing.T) {
	policy := newBlockPolicy(parseArgs([]string{"shield", "--apps", "superfocus.exe,explorer.exe,slack.exe"}), "sffocuswatch.exe")
	for _, id := range []string{"superfocus.exe", "superfocus staging.exe", "superfocus clone.exe", "explorer.exe", "sffocuswatch.exe", "electron.exe"} {
		if policy.shouldBlock(id) {
			t.Fatalf("%s must be exempt", id)
		}
	}
	if !policy.shouldBlock("slack.exe") {
		t.Fatal("slack.exe should be blocked")
	}
}

func TestShouldBlockAllowList(t *testing.T) {
	policy := newBlockPolicy(parseArgs([]string{"shield", "--apps", "slack.exe", "--allow", "code.exe"}), "sffocuswatch.exe")
	if policy.shouldBlock("code.exe") {
		t.Fatal("allowed app should not be blocked")
	}
	if !policy.shouldBlock("slack.exe") {
		t.Fatal("app outside the allow list should be blocked")
	}
	if !policy.shouldBlock("notepad.exe") {
		t.Fatal("every non-exempt app outside the allow list should be blocked")
	}
	if policy.shouldBlock("explorer.exe") {
		t.Fatal("exempt app should stay exempt in allow mode")
	}
}

func TestShouldBlockEmptyAllowListClosesNothing(t *testing.T) {
	policy := newBlockPolicy(parseArgs([]string{"shield", "--apps", "slack.exe", "--allow", ""}), "sffocuswatch.exe")
	if policy.shouldBlock("slack.exe") || policy.shouldBlock("notepad.exe") {
		t.Fatal("an explicit empty allow list must close nothing")
	}
}

func TestShouldBlockBlockAll(t *testing.T) {
	policy := newBlockPolicy(parseArgs([]string{"shield", "--apps", "slack.exe", "--block-all"}), "sffocuswatch.exe")
	if !policy.shouldBlock("notepad.exe") {
		t.Fatal("block-all should block every non-exempt app")
	}
	if policy.shouldBlock("explorer.exe") || policy.shouldBlock("superfocus.exe") {
		t.Fatal("block-all must keep exempt apps open")
	}
}

func TestShouldBlockCustomExempt(t *testing.T) {
	policy := newBlockPolicy(parseArgs([]string{"shield", "--apps", "slack.exe", "--exempt", "Slack.exe"}), "sffocuswatch.exe")
	if policy.shouldBlock("slack.exe") {
		t.Fatal("--exempt app should not be blocked")
	}
}

func TestDryRunTargetsDeduplicatesAndSorts(t *testing.T) {
	policy := newBlockPolicy(parseArgs([]string{"shield", "--apps", "slack.exe,chrome.exe"}), "sffocuswatch.exe")
	running := []runningProcess{
		{PID: 1, BundleID: "slack.exe", Name: "Slack"},
		{PID: 2, BundleID: "slack.exe", Name: "Slack"},
		{PID: 3, BundleID: "chrome.exe", Name: "Chrome"},
		{PID: 4, BundleID: "explorer.exe", Name: "Explorer"},
		{PID: 5, BundleID: "notepad.exe", Name: "Notepad"},
	}
	targets := dryRunTargets(policy, running)
	want := []shieldTarget{
		{BundleID: "chrome.exe", Name: "Chrome"},
		{BundleID: "slack.exe", Name: "Slack"},
	}
	if !reflect.DeepEqual(targets, want) {
		t.Fatalf("targets = %+v, want %+v", targets, want)
	}
}

func TestDryRunTargetsEmptyAllowList(t *testing.T) {
	policy := newBlockPolicy(parseArgs([]string{"shield", "--apps", "slack.exe", "--allow", ""}), "sffocuswatch.exe")
	targets := dryRunTargets(policy, []runningProcess{{PID: 1, BundleID: "slack.exe", Name: "Slack"}})
	if len(targets) != 0 {
		t.Fatalf("targets = %+v, want empty", targets)
	}
}

func TestJSONEventShapesMatchTheMacHelper(t *testing.T) {
	blocked, err := json.Marshal(blockedEvent{Blocked: "slack.exe", Name: "Slack", Reason: "launched"})
	if err != nil {
		t.Fatal(err)
	}
	if string(blocked) != `{"blocked":"slack.exe","name":"Slack","reason":"launched"}` {
		t.Fatalf("blocked event = %s", blocked)
	}
	plain, err := json.Marshal(blockedEvent{Blocked: "slack.exe", Name: "Slack"})
	if err != nil {
		t.Fatal(err)
	}
	if string(plain) != `{"blocked":"slack.exe","name":"Slack"}` {
		t.Fatalf("plain blocked event = %s", plain)
	}
	front := "slack.exe"
	watch, err := json.Marshal(watchEvent{Front: &front, Name: "Slack"})
	if err != nil {
		t.Fatal(err)
	}
	if string(watch) != `{"front":"slack.exe","name":"Slack"}` {
		t.Fatalf("watch event = %s", watch)
	}
	none, err := json.Marshal(watchEvent{})
	if err != nil {
		t.Fatal(err)
	}
	if string(none) != `{"front":null}` {
		t.Fatalf("empty watch event = %s", none)
	}
	dry := shieldDryRun{DryRun: true, Apps: []string{"slack.exe"}, Allow: []string{}, BlockAll: false, Targets: []shieldTarget{}}
	encoded, err := json.Marshal(dry)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) != `{"dryRun":true,"apps":["slack.exe"],"allow":[],"blockAll":false,"targets":[]}` {
		t.Fatalf("shield dry-run = %s", encoded)
	}
	watchDry := watchDryRun{DryRun: true}
	encoded, err = json.Marshal(watchDry)
	if err != nil {
		t.Fatal(err)
	}
	if string(encoded) != `{"dryRun":true,"front":null}` {
		t.Fatalf("watch dry-run = %s", encoded)
	}
}
