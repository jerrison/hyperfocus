package main

import (
	"os"
	"path/filepath"
	"strings"
)

func usage() string {
	return "sffocuswatch " + helperVersion + "\n" +
		"Usage:\n" +
		"  sffocuswatch installed-apps\n" +
		"  sffocuswatch list-apps\n" +
		"  sffocuswatch shield --apps <exeNames> [--allow <exeNames>] [--block-all] [--exempt <exeNames>] [--dry-run]\n" +
		"  sffocuswatch watch --apps <exeNames> [--dry-run]\n" +
		"  sffocuswatch --version\n"
}

func ownExeName() string {
	exe, err := os.Executable()
	if err != nil {
		return ""
	}
	return strings.ToLower(filepath.Base(exe))
}

func main() {
	parsed := parseArgs(os.Args[1:])
	if parsed.showVersion {
		stdoutLine("sffocuswatch " + helperVersion)
		return
	}
	if parsed.showHelp {
		stdoutLine(usage())
		return
	}
	switch parsed.command {
	case "installed-apps":
		apps := installedApps()
		if apps == nil {
			apps = []installedApp{}
		}
		emitJSON(apps)
	case "list-apps":
		apps := runningApps()
		if apps == nil {
			apps = []runningApp{}
		}
		emitJSON(apps)
	case "shield":
		runShield(newBlockPolicy(parsed, ownExeName()), parsed)
	case "watch":
		runWatch(parsed)
	case "":
		fail(usage(), 2)
	default:
		fail("unknown command \""+parsed.command+"\"\n"+usage(), 2)
	}
}
