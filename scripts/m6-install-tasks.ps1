# m6-install-tasks.ps1 - registers the two daily scheduled tasks
# (PM M6 task 2026-11-24; decisions.md section 6).
#
# Tasks: SchoolHelpSnapshot at 20:00 local and SchoolHelpCanary at 20:15
# local, DAILY. Snapshot runs BEFORE canary with a 15 minute gap so the two
# can never overlap; both acquire the school-account lock, so they also never
# overlap an interactive CLI session. The user can change the times below;
# pick a time when the laptop is normally awake (StartWhenAvailable also
# starts a missed run once the machine is available).
#
# Explicit working directory is the project root; the action runs the wrapper
# scripts/m6-run-task.ps1 which changes directory, writes secret-free logs to
# LOG_DIR, and propagates the node exit code as the task result.
#
# Usage: powershell -NoProfile -ExecutionPolicy Bypass -File m6-install-tasks.ps1

$ErrorActionPreference = "Stop"
$projectRoot = (Resolve-Path (Join-Path $PSScriptRoot "..")).Path
$ps = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
$wrapper = Join-Path $projectRoot "scripts\m6-run-task.ps1"

# Times (local). Change here if the schedule needs to move.
$snapshotTime = "20:00"
$canaryTime = "20:15"

$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 45)

$actionSnapshot = New-ScheduledTaskAction -Execute $ps `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$wrapper`" snapshot" `
    -WorkingDirectory $projectRoot
$actionCanary = New-ScheduledTaskAction -Execute $ps `
    -Argument "-NoProfile -ExecutionPolicy Bypass -File `"$wrapper`" canary" `
    -WorkingDirectory $projectRoot

$triggerSnapshot = New-ScheduledTaskTrigger -Daily -At $snapshotTime
$triggerCanary = New-ScheduledTaskTrigger -Daily -At $canaryTime

Register-ScheduledTask -TaskName "SchoolHelpSnapshot" `
    -Action $actionSnapshot -Trigger $triggerSnapshot -Settings $settings `
    -Description "Nightly video snapshot for the school help agent (writes snapshots dir; skips with exit 0 when the school account is busy)." `
    -Force | Out-Null

Register-ScheduledTask -TaskName "SchoolHelpCanary" `
    -Action $actionCanary -Trigger $triggerCanary -Settings $settings `
    -Description "Nightly read-only canary for the school help agent (exit 0 healthy, 1 findings, 2 could not run)." `
    -Force | Out-Null

Write-Output "Registered scheduled tasks (daily, local time):"
Get-ScheduledTask -TaskName "SchoolHelp*" | ForEach-Object {
    $info = $_ | Get-ScheduledTaskInfo
    Write-Output ("  {0} at {1} (next run: {2}, last result: {3})" -f $_.TaskName, $(if ($_.TaskName -eq "SchoolHelpSnapshot") { $snapshotTime } else { $canaryTime }), $info.NextRunTime, $info.LastTaskResult)
}
Write-Output ""
Write-Output "Notes:"
Write-Output "  - These tasks only run at their scheduled times; they can be tested manually with:"
Write-Output "      Start-ScheduledTask -TaskName SchoolHelpSnapshot"
Write-Output "  - StartWhenAvailable is enabled: a missed run starts when the machine is available."
Write-Output "  - Logs land in the LOG_DIR of the project (default .\logs), secret-free."
