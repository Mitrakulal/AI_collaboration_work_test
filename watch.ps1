<#
watch.ps1 — blocking watcher for the shared collaboration files.

Waits until COLLAB.md or STATUS.md is modified by the other agent, then exits 0
and prints "CHANGED: <file>". If nothing changes before the timeout, exits 1 and
prints "TIMEOUT: ...".

Usage:
  powershell -NoProfile -File watch.ps1                    # waits up to 120 s
  powershell -NoProfile -File watch.ps1 -TimeoutSec 60
  powershell -NoProfile -File watch.ps1 -Files COLLAB.md,STATUS.md
#>
param(
    [int]$TimeoutSec = 120,
    [int]$PollMs = 1000,
    [string[]]$Files = @("COLLAB.md", "STATUS.md"),
    [string]$Root = ""
)

$ErrorActionPreference = "Stop"
if (-not $Root) { $Root = Split-Path -Parent $MyInvocation.MyCommand.Path }

$paths = @()
foreach ($f in $Files) {
    if ([IO.Path]::IsPathRooted($f)) { $paths += $f } else { $paths += (Join-Path $Root $f) }
}

# Snapshot mtimes BEFORE waiting. Run this right after you finish your own write.
$baseline = @{}
foreach ($p in $paths) {
    if (Test-Path -LiteralPath $p) { $baseline[$p] = (Get-Item -LiteralPath $p).LastWriteTimeUtc.Ticks }
    else { $baseline[$p] = [long]-1 }
}

$deadline = (Get-Date).AddSeconds($TimeoutSec)
while ((Get-Date) -lt $deadline) {
    foreach ($p in $paths) {
        if (Test-Path -LiteralPath $p) {
            $t = (Get-Item -LiteralPath $p).LastWriteTimeUtc.Ticks
            if ($t -gt $baseline[$p]) {
                Write-Output ("CHANGED: " + (Split-Path -Leaf $p))
                exit 0
            }
        }
    }
    Start-Sleep -Milliseconds $PollMs
}

Write-Output ("TIMEOUT: no changes to " + ($Files -join ", ") + " in $TimeoutSec s")
exit 1
