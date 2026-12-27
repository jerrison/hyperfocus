//go:build !windows

package main

func installedApps() []installedApp {
	return nil
}

func runningApps() []runningApp {
	return nil
}

func runningProcesses() []runningProcess {
	return nil
}

func foregroundProcess() runningProcess {
	return runningProcess{}
}

func closeProcess(app runningProcess) {}

func hideProcess(app runningProcess) {}
