package main

import (
	"strings"
	"time"
)

func runWatch(parsed parsedArgs) {
	watched := make(map[string]bool, len(parsed.apps))
	for _, id := range parsed.apps {
		watched[strings.ToLower(id)] = true
	}
	current := func() (string, string) {
		front := foregroundProcess()
		id := strings.ToLower(front.BundleID)
		if id == "" || !watched[id] {
			return "", ""
		}
		return id, front.Name
	}
	if parsed.dryRun {
		id, name := current()
		event := watchDryRun{DryRun: true}
		if id != "" {
			event.Front = &id
			event.Name = name
		}
		emitJSON(event)
		return
	}
	lastFront := ""
	hasEmitted := false
	emitIfChanged := func(force bool) {
		id, name := current()
		if !force && hasEmitted && id == lastFront {
			return
		}
		hasEmitted = true
		lastFront = id
		event := watchEvent{}
		if id != "" {
			event.Front = &id
			event.Name = name
		}
		emitJSON(event)
	}
	emitIfChanged(true)
	ticker := time.NewTicker(1 * time.Second)
	defer ticker.Stop()
	for range ticker.C {
		emitIfChanged(false)
	}
}
