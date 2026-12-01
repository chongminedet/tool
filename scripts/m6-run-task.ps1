# m6-run-task.ps1 - scheduled-task wrapper (PM M6 task 2026-11-24).
# Changes directory to the project root, runs the requested entry point with
# node/tsx, writes the secret-free output to a log file in LOG_DIR (default
# ./logs), and propagates the node exit code as the task result so the
# scheduler records it. Both scheduled tasks call this wrapper.
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File m6-run-task.ps1 snapshot|canary

param(
    [Parameter(Mandatory = $true)]
    [ValidateSet("snapshot", "canary")]
    [string]$Task
)

$ErrorActionPreference = "Continue"
Set-Location -Path (Join-Path $PSScriptRoot "..")
$projectRoot = (Get-Location).Path

# LOG_DIR: read from .env when present, else default ./logs (no secrets read).
$logDir = Join-Path $projectRoot "logs"
$envFile = Join-Path $projectRoot ".env"
if (Test-Path $envFile) {
    foreach ($line in Get-Content $envFile) {
        if ($line -match '^\s*LOG_DIR\s*=\s*(.+?)\s*$') {
            $logDir = Join-Path $projectRoot $Matches[1]
        }
    }
}
if (-not (Test-Path $logDir)) { New-Item -ItemType Directory -Path $logDir | Out-Null }

$stamp = Get-Date -Format "yyyy-MM-dd"
$logFile = Join-Path $logDir "$Task-$stamp.log"
$started = Get-Date -Format "o"

if ($Task -eq "snapshot") { $entry = "scripts/m6-snapshot.ts" } else { $entry = "src/canary.ts" }

"" | Add-Content -Path $logFile
"=== $Task run started $started (working dir $projectRoot) ===" | Add-Content -Path $logFile

$output = & npx tsx $entry 2>&1
$code = $LASTEXITCODE

($output | ForEach-Object { "$_" }) | Add-Content -Path $logFile
"=== $Task run finished exit=$code ===" | Add-Content -Path $logFile

# Echo to the console as well (useful for manual runs).
$output
exit $code
