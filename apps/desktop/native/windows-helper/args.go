package main

import "strings"

const helperVersion = "1.0.0"

var systemExemptApps = []string{
	"superfocus.exe",
	"superfocus staging.exe",
	"superfocus clone.exe",
	"explorer.exe",
	"sffocuswatch.exe",
	"electron.exe",
}

type parsedArgs struct {
	command        string
	apps           []string
	allow          []string
	allowSpecified bool
	blockAll       bool
	exempt         []string
	dryRun         bool
	showVersion    bool
	showHelp       bool
}

func splitList(value string) []string {
	parts := strings.Split(value, ",")
	out := make([]string, 0, len(parts))
	for _, part := range parts {
		trimmed := strings.ToLower(strings.TrimSpace(part))
		if trimmed != "" {
			out = append(out, trimmed)
		}
	}
	return out
}

func parseArgs(arguments []string) parsedArgs {
	var parsed parsedArgs
	for index := 0; index < len(arguments); index++ {
		arg := arguments[index]
		switch arg {
		case "--apps":
			index++
			if index < len(arguments) {
				parsed.apps = splitList(arguments[index])
			}
		case "--allow":
			parsed.allowSpecified = true
			index++
			if index < len(arguments) {
				parsed.allow = splitList(arguments[index])
			}
		case "--block-all":
			parsed.blockAll = true
		case "--exempt":
			index++
			if index < len(arguments) {
				parsed.exempt = splitList(arguments[index])
			}
		case "--dry-run":
			parsed.dryRun = true
		case "--version", "-v":
			parsed.showVersion = true
		case "--help", "-h":
			parsed.showHelp = true
		default:
			if parsed.command == "" && !strings.HasPrefix(arg, "-") {
				parsed.command = arg
			}
		}
	}
	return parsed
}

func isSystemExempt(id string) bool {
	lower := strings.ToLower(id)
	for _, app := range systemExemptApps {
		if app == lower {
			return true
		}
	}
	return false
}

func exemptSet(extra []string, ownExe string) map[string]bool {
	set := make(map[string]bool, len(systemExemptApps)+len(extra)+1)
	for _, id := range systemExemptApps {
		set[strings.ToLower(id)] = true
	}
	for _, id := range extra {
		set[strings.ToLower(id)] = true
	}
	if ownExe != "" {
		set[strings.ToLower(ownExe)] = true
	}
	return set
}

type blockPolicy struct {
	apps           map[string]bool
	allow          map[string]bool
	allowSpecified bool
	blockAll       bool
	exempt         map[string]bool
}

func newBlockPolicy(parsed parsedArgs, ownExe string) blockPolicy {
	apps := make(map[string]bool, len(parsed.apps))
	for _, id := range parsed.apps {
		apps[strings.ToLower(id)] = true
	}
	allow := make(map[string]bool, len(parsed.allow))
	for _, id := range parsed.allow {
		allow[strings.ToLower(id)] = true
	}
	return blockPolicy{
		apps:           apps,
		allow:          allow,
		allowSpecified: parsed.allowSpecified,
		blockAll:       parsed.blockAll,
		exempt:         exemptSet(parsed.exempt, ownExe),
	}
}

func (policy blockPolicy) shouldBlock(appID string) bool {
	id := strings.ToLower(strings.TrimSpace(appID))
	if id == "" {
		return false
	}
	if policy.exempt[id] {
		return false
	}
	if policy.blockAll {
		return true
	}
	if policy.allowSpecified {
		return len(policy.allow) > 0 && !policy.allow[id]
	}
	return policy.apps[id]
}
