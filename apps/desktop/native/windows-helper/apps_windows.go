//go:build windows

package main

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"os/exec"
	"path/filepath"
	"sort"
	"strings"
	"sync"
	"syscall"
	"time"
	"unicode"
	"unicode/utf16"
	"unsafe"
)

const (
	processQueryLimitedInformation = 0x1000
	processTerminate               = 0x0001
	stillActive                    = 259
	swMinimize                     = 6
	wmClose                        = 0x0010
	gwlExStyle                     = 0xFFFFFFEC
	wsExToolWindow                 = 0x00000080
)

var (
	user32DLL   = syscall.NewLazyDLL("user32.dll")
	kernel32DLL = syscall.NewLazyDLL("kernel32.dll")

	procEnumWindows                = user32DLL.NewProc("EnumWindows")
	procIsWindowVisible            = user32DLL.NewProc("IsWindowVisible")
	procGetWindowTextLengthW       = user32DLL.NewProc("GetWindowTextLengthW")
	procGetWindowTextW             = user32DLL.NewProc("GetWindowTextW")
	procGetWindowThreadProcessID   = user32DLL.NewProc("GetWindowThreadProcessId")
	procGetForegroundWindow        = user32DLL.NewProc("GetForegroundWindow")
	procShowWindow                 = user32DLL.NewProc("ShowWindow")
	procPostMessageW               = user32DLL.NewProc("PostMessageW")
	procGetWindowLongW             = user32DLL.NewProc("GetWindowLongW")
	procOpenProcess                = kernel32DLL.NewProc("OpenProcess")
	procCloseHandle                = kernel32DLL.NewProc("CloseHandle")
	procQueryFullProcessImageNameW = kernel32DLL.NewProc("QueryFullProcessImageNameW")
	procGetExitCodeProcess         = kernel32DLL.NewProc("GetExitCodeProcess")
	procTerminateProcess           = kernel32DLL.NewProc("TerminateProcess")
)

type windowInfo struct {
	hwnd  uintptr
	pid   uint32
	title string
}

var (
	enumCallbackOnce sync.Once
	enumCallback     uintptr
	enumResult       []windowInfo
)

func enumWindowsProc(hwnd uintptr, _ uintptr) uintptr {
	if visible, _, _ := procIsWindowVisible.Call(hwnd); visible == 0 {
		return 1
	}
	exStyle, _, _ := procGetWindowLongW.Call(hwnd, uintptr(gwlExStyle))
	if exStyle&wsExToolWindow != 0 {
		return 1
	}
	var pid uint32
	procGetWindowThreadProcessID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	if pid == 0 {
		return 1
	}
	enumResult = append(enumResult, windowInfo{hwnd: hwnd, pid: pid, title: windowText(hwnd)})
	return 1
}

func enumWindows() []windowInfo {
	enumCallbackOnce.Do(func() {
		enumCallback = syscall.NewCallback(enumWindowsProc)
	})
	enumResult = nil
	procEnumWindows.Call(enumCallback, 0)
	out := make([]windowInfo, len(enumResult))
	copy(out, enumResult)
	return out
}

func windowText(hwnd uintptr) string {
	length, _, _ := procGetWindowTextLengthW.Call(hwnd)
	if length == 0 {
		return ""
	}
	buf := make([]uint16, length+1)
	copied, _, _ := procGetWindowTextW.Call(hwnd, uintptr(unsafe.Pointer(&buf[0])), uintptr(len(buf)))
	if copied == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf[:copied])
}

func processExePath(pid uint32) string {
	handle, _, _ := procOpenProcess.Call(processQueryLimitedInformation, 0, uintptr(pid))
	if handle == 0 {
		return ""
	}
	defer procCloseHandle.Call(handle)
	buf := make([]uint16, 32768)
	size := uint32(len(buf))
	ok, _, _ := procQueryFullProcessImageNameW.Call(handle, 0, uintptr(unsafe.Pointer(&buf[0])), uintptr(unsafe.Pointer(&size)))
	if ok == 0 || size == 0 {
		return ""
	}
	return syscall.UTF16ToString(buf[:size])
}

func processExeName(pid uint32) string {
	path := processExePath(pid)
	if path == "" {
		return ""
	}
	return strings.ToLower(filepath.Base(path))
}

func friendlyName(exe string) string {
	name := strings.TrimSuffix(exe, ".exe")
	if name == "" {
		return exe
	}
	runes := []rune(name)
	runes[0] = unicode.ToUpper(runes[0])
	return string(runes)
}

func runningProcesses() []runningProcess {
	windows := enumWindows()
	byPID := make(map[uint32]runningProcess)
	order := make([]uint32, 0, len(windows))
	for _, window := range windows {
		if window.pid == 0 {
			continue
		}
		if existing, ok := byPID[window.pid]; ok {
			if existing.Window == 0 && window.title != "" {
				existing.Window = window.hwnd
				byPID[window.pid] = existing
			}
			continue
		}
		exe := processExeName(window.pid)
		if exe == "" || !strings.HasSuffix(exe, ".exe") {
			continue
		}
		if exe == "explorer.exe" || exe == "sffocuswatch.exe" || exe == ownExeName() || isSystemExempt(exe) {
			continue
		}
		byPID[window.pid] = runningProcess{
			PID:      window.pid,
			BundleID: exe,
			Name:     friendlyName(exe),
			Window:   window.hwnd,
		}
		order = append(order, window.pid)
	}
	out := make([]runningProcess, 0, len(order))
	for _, pid := range order {
		out = append(out, byPID[pid])
	}
	return out
}

func runningApps() []runningApp {
	seen := make(map[string]bool)
	apps := make([]runningApp, 0)
	for _, app := range runningProcesses() {
		if seen[app.BundleID] {
			continue
		}
		seen[app.BundleID] = true
		apps = append(apps, runningApp{BundleID: app.BundleID, Name: app.Name})
	}
	sort.Slice(apps, func(i, j int) bool {
		left := strings.ToLower(apps[i].Name)
		right := strings.ToLower(apps[j].Name)
		if left == right {
			return apps[i].BundleID < apps[j].BundleID
		}
		return left < right
	})
	return apps
}

func foregroundProcess() runningProcess {
	hwnd, _, _ := procGetForegroundWindow.Call()
	if hwnd == 0 {
		return runningProcess{}
	}
	var pid uint32
	procGetWindowThreadProcessID.Call(hwnd, uintptr(unsafe.Pointer(&pid)))
	if pid == 0 {
		return runningProcess{}
	}
	exe := processExeName(pid)
	if exe == "" {
		return runningProcess{}
	}
	return runningProcess{PID: pid, BundleID: exe, Name: friendlyName(exe), Window: hwnd}
}

func isProcessAlive(pid uint32) bool {
	handle, _, _ := procOpenProcess.Call(processQueryLimitedInformation, 0, uintptr(pid))
	if handle == 0 {
		return false
	}
	defer procCloseHandle.Call(handle)
	var code uint32
	ok, _, _ := procGetExitCodeProcess.Call(handle, uintptr(unsafe.Pointer(&code)))
	if ok == 0 {
		return false
	}
	return code == stillActive
}

func terminateProcess(pid uint32) {
	handle, _, _ := procOpenProcess.Call(processTerminate, 0, uintptr(pid))
	if handle == 0 {
		return
	}
	defer procCloseHandle.Call(handle)
	procTerminateProcess.Call(handle, 1)
}

func closeProcess(app runningProcess) {
	for _, window := range enumWindows() {
		if window.pid == app.PID {
			procPostMessageW.Call(window.hwnd, wmClose, 0, 0)
		}
	}
	go func(pid uint32, exe string) {
		time.Sleep(1 * time.Second)
		if isProcessAlive(pid) && processExeName(pid) == exe {
			terminateProcess(pid)
		}
	}(app.PID, app.BundleID)
}

func hideProcess(app runningProcess) {
	for _, window := range enumWindows() {
		if window.pid == app.PID {
			procShowWindow.Call(window.hwnd, swMinimize)
		}
	}
}

const installedAppsScript = `$ErrorActionPreference = 'SilentlyContinue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Drawing
$seen = @{}
$results = New-Object System.Collections.ArrayList
function Add-FoundApp([string]$name, [string]$exe) {
  if (-not $name -or -not $exe) { return }
  $exe = $exe.Trim()
  if ($exe.StartsWith('"')) {
    $end = $exe.IndexOf('"', 1)
    if ($end -gt 1) { $exe = $exe.Substring(1, $end - 1) }
  }
  $lower = $exe.ToLowerInvariant()
  $idx = $lower.IndexOf('.exe')
  if ($idx -lt 0) { return }
  $exe = $exe.Substring(0, $idx + 4)
  if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { return }
  $file = [System.IO.Path]::GetFileName($exe).ToLowerInvariant()
  if (-not $file.EndsWith('.exe')) { return }
  if ($file -match '(unins|setup|install|update|crash|report)') { return }
  if ($file -eq 'explorer.exe' -or $file -eq 'sffocuswatch.exe' -or $file -eq 'electron.exe' -or $file -eq 'superfocus.exe' -or $file -eq 'superfocus clone.exe' -or $file -eq 'superfocus staging.exe') { return }
  if ($seen.ContainsKey($file)) { return }
  $seen[$file] = $true
  $icon = $null
  try {
    $ic = [System.Drawing.Icon]::ExtractAssociatedIcon($exe)
    if ($ic) {
      $bmp = $ic.ToBitmap()
      $ms = New-Object System.IO.MemoryStream
      $bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
      $icon = 'data:image/png;base64,' + [Convert]::ToBase64String($ms.ToArray())
      $bmp.Dispose()
      $ic.Dispose()
      $ms.Dispose()
    }
  } catch {}
  $entry = @{ name = $name.Trim(); bundleId = $file }
  if ($icon) { $entry.icon = $icon }
  [void]$results.Add($entry)
}
$shell = New-Object -ComObject WScript.Shell
$dirs = @([Environment]::GetFolderPath('CommonPrograms'), [Environment]::GetFolderPath('Programs'))
foreach ($dir in $dirs) {
  if (-not $dir) { continue }
  if (-not (Test-Path -LiteralPath $dir)) { continue }
  Get-ChildItem -LiteralPath $dir -Recurse -Filter '*.lnk' | ForEach-Object {
    try {
      $sc = $shell.CreateShortcut($_.FullName)
      $target = $sc.TargetPath
      if ($target -and $target.ToLowerInvariant().EndsWith('.exe')) {
        Add-FoundApp $_.BaseName $target
      }
    } catch {}
  }
}
$roots = @(
  'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKLM:\SOFTWARE\WOW6432Node\Microsoft\Windows\CurrentVersion\Uninstall\*',
  'HKCU:\SOFTWARE\Microsoft\Windows\CurrentVersion\Uninstall\*'
)
foreach ($root in $roots) {
  Get-ItemProperty -Path $root | ForEach-Object {
    $name = $_.DisplayName
    $iconPath = $_.DisplayIcon
    if (-not $name -or -not $iconPath) { return }
    if ($name -match '^(Update for|Security Update|Hotfix|Microsoft Visual C\+\+|Windows Software Development Kit|Windows SDK|\.NET|Microsoft Edge Update|Microsoft Update)') { return }
    Add-FoundApp $name $iconPath
  }
}
if ($results.Count -eq 0) {
  Write-Output '[]'
} else {
  Write-Output (ConvertTo-Json -InputObject @($results) -Compress -Depth 3)
}
`

func encodePowerShell(script string) string {
	units := utf16.Encode([]rune(script))
	bytes := make([]byte, len(units)*2)
	for index, unit := range units {
		bytes[index*2] = byte(unit)
		bytes[index*2+1] = byte(unit >> 8)
	}
	return base64.StdEncoding.EncodeToString(bytes)
}

func installedApps() []installedApp {
	ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
	defer cancel()
	command := exec.CommandContext(
		ctx,
		"powershell.exe",
		"-NoProfile",
		"-NonInteractive",
		"-ExecutionPolicy",
		"Bypass",
		"-EncodedCommand",
		encodePowerShell(installedAppsScript),
	)
	command.SysProcAttr = &syscall.SysProcAttr{HideWindow: true}
	output, err := command.Output()
	if err != nil && len(output) == 0 {
		return nil
	}
	text := strings.TrimSpace(string(output))
	if text == "" {
		return nil
	}
	if strings.HasPrefix(text, "{") {
		text = "[" + text + "]"
	}
	var parsed []installedApp
	if err := json.Unmarshal([]byte(text), &parsed); err != nil {
		return nil
	}
	seen := make(map[string]bool)
	apps := make([]installedApp, 0, len(parsed))
	for _, app := range parsed {
		id := strings.ToLower(strings.TrimSpace(app.BundleID))
		name := strings.TrimSpace(app.Name)
		if id == "" || name == "" || !strings.HasSuffix(id, ".exe") || seen[id] {
			continue
		}
		seen[id] = true
		apps = append(apps, installedApp{Name: name, BundleID: id, Icon: app.Icon})
	}
	sort.Slice(apps, func(i, j int) bool {
		left := strings.ToLower(apps[i].Name)
		right := strings.ToLower(apps[j].Name)
		if left == right {
			return apps[i].BundleID < apps[j].BundleID
		}
		return left < right
	})
	return apps
}
