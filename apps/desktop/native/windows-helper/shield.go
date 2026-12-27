package main

import (
	"sort"
	"time"
)

type runningProcess struct {
	PID      uint32
	BundleID string
	Name     string
	Window   uintptr
}

func sortedKeys(set map[string]bool) []string {
	keys := make([]string, 0, len(set))
	for key := range set {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

func dryRunTargets(policy blockPolicy, running []runningProcess) []shieldTarget {
	targets := make([]shieldTarget, 0)
	seen := make(map[string]bool)
	for _, app := range running {
		if !policy.shouldBlock(app.BundleID) || seen[app.BundleID] {
			continue
		}
		seen[app.BundleID] = true
		targets = append(targets, shieldTarget{BundleID: app.BundleID, Name: app.Name})
	}
	sort.Slice(targets, func(i, j int) bool { return targets[i].BundleID < targets[j].BundleID })
	return targets
}

func runShield(policy blockPolicy, parsed parsedArgs) {
	if parsed.dryRun {
		emitJSON(shieldDryRun{
			DryRun:   true,
			Apps:     sortedKeys(policy.apps),
			Allow:    sortedKeys(policy.allow),
			BlockAll: policy.blockAll,
			Targets:  dryRunTargets(policy, runningProcesses()),
		})
		return
	}
	known := make(map[uint32]bool)
	for _, app := range runningProcesses() {
		known[app.PID] = true
	}
	check := func() {
		running := runningProcesses()
		alive := make(map[uint32]bool, len(running))
		front := foregroundProcess()
		for _, app := range running {
			alive[app.PID] = true
			if !policy.shouldBlock(app.BundleID) {
				continue
			}
			if !known[app.PID] {
				known[app.PID] = true
				emitJSON(blockedEvent{Blocked: app.BundleID, Name: app.Name, Reason: "launched"})
				closeProcess(app)
				continue
			}
			if front.PID == app.PID {
				emitJSON(blockedEvent{Blocked: app.BundleID, Name: app.Name})
			}
			hideProcess(app)
		}
		for pid := range known {
			if !alive[pid] {
				delete(known, pid)
			}
		}
	}
	check()
	ticker := time.NewTicker(300 * time.Millisecond)
	defer ticker.Stop()
	for range ticker.C {
		check()
	}
}
