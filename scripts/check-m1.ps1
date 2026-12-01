# scripts/check-m1.ps1 — proves the M1 guard (src/lib/guard.ts) works.
#
# V2 Phase 1: the login session lives in .data/app.sqlite (cookies table), not
# in a raw auth.json file. If that session is missing, every read must fail
# with a clear plain-text message telling the user to run "npm run login",
# and exit non-zero.
#
# Exit codes from THIS script:
#   0 = guard behaved exactly as designed
#   1 = guard is broken (no message, or wrong exit code)
#
# Usage:
#   powershell -NoProfile -ExecutionPolicy Bypass -File scripts/check-m1.ps1
#   ... -File scripts/check-m1.ps1 -ForceMissing   # always test the failing path
#        (points DATA_DIR at an empty folder and AUTH_STATE_PATH at a path that
#         does not exist, so no session can be found even on a logged-in machine)

param(
    [switch]$ForceMissing
)

$ErrorActionPreference = "Continue"
Set-Location -Path (Join-Path $PSScriptRoot "..")

$dbPath = Join-Path (Get-Location) ".data\app.sqlite"
Write-Output "check-m1: project root = $(Get-Location)"
Write-Output "check-m1: looking for login state at $dbPath"

if ((Test-Path $dbPath) -and (-not $ForceMissing)) {
    Write-Output "check-m1: session store PRESENT -> the guard should pass; running npm run m1:prove ..."
    npm run m1:prove
    exit $LASTEXITCODE
}

Write-Output "check-m1: session store MISSING -> the guard must fail with instructions. Running npm run m1:prove (expected to fail)..."

$env:DATA_DIR = Join-Path $env:TEMP "check-m1-empty-data"
$env:AUTH_STATE_PATH = Join-Path $env:TEMP "check-m1-no-legacy-auth.json"
New-Item -ItemType Directory -Force -Path $env:DATA_DIR | Out-Null

$out = npm run m1:prove 2>&1 | Out-String
Write-Output $out

if (($LASTEXITCODE -ne 0) -and ($out -match "npm run login")) {
    Write-Output "check-m1: PASS - the guard failed exactly as designed (clear plain-text message + non-zero exit)."
    exit 0
}

Write-Output "check-m1: FAIL - the guard did not produce the expected plain-text message and/or non-zero exit."
exit 1
