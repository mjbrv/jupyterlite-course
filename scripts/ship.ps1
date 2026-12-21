<#
.SYNOPSIS
  Push the commit that was just made, and for a major change first record it
  in docs/changelogs.

.DESCRIPTION
  Run after the change itself is committed. It never stages or commits
  anything except the changelog files it writes.

  Minor change:  pushes the current branch.
  Major change:  writes docs/changelogs/<yyyy-MM-dd>/<N>. <slug>-<yyyy-MM-dd-HHmm>.md
                 (N starts at 1 each day), appends an entry to
                 docs/changelogs/changelog.json, commits both, then pushes.

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/ship.ps1
.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts/ship.ps1 -Major `
    -Summary "sepia and sage themes" `
    -Description "Adds Sepia and Sage reading themes beside Light and Dark."
#>
param(
  [switch]$Major,
  [string]$Summary,       # a few words; becomes the file name
  [string]$Description,   # one or two lines; goes to the file and the JSON report
  [string]$Details,       # optional extra markdown for the changelog file
  [switch]$NoPush,        # write and commit the changelog, but do not push
  [switch]$DryRun         # print what would happen, change nothing
)

$ErrorActionPreference = 'Stop'
$utf8 = New-Object System.Text.UTF8Encoding($false)

function Invoke-Git {
  # No 2>&1: in Windows PowerShell 5.1 that turns git's stderr chatter into errors.
  $out = & git @args
  if ($LASTEXITCODE -ne 0) { throw "git $($args -join ' ') failed (exit $LASTEXITCODE)." }
  return $out
}

$root = (Invoke-Git rev-parse --show-toplevel | Select-Object -First 1).Trim()
Set-Location $root
$branch = (Invoke-Git branch --show-current | Select-Object -First 1).Trim()
if (-not $branch) { throw 'Detached HEAD: check out a branch before shipping.' }

if ($Major) {
  if (-not $Summary)     { throw '-Major needs -Summary (a few words).' }
  if (-not $Description) { throw '-Major needs -Description (one or two lines).' }

  $now     = Get-Date
  $day     = $now.ToString('yyyy-MM-dd')
  $time    = $now.ToString('HH:mm')
  $stamp   = $now.ToString('yyyy-MM-dd-HHmm')
  $baseDir = Join-Path $root 'docs/changelogs'
  $dayDir  = Join-Path $baseDir $day

  # Next counter for today: one more than the highest "<N>. " file in the folder.
  $counter = 1
  if (Test-Path $dayDir) {
    $nums = Get-ChildItem $dayDir -File -Filter '*.md' |
      ForEach-Object { if ($_.Name -match '^(\d+)\.') { [int]$Matches[1] } }
    if ($nums) { $counter = ($nums | Measure-Object -Maximum).Maximum + 1 }
  }

  $slug = ($Summary.ToLowerInvariant() -replace '[^a-z0-9]+', '-').Trim('-')
  if ($slug.Length -gt 60) { $slug = $slug.Substring(0, 60).Trim('-') }
  if (-not $slug) { $slug = 'change' }
  $fileName = "$counter. $slug-$stamp.md"
  $filePath = Join-Path $dayDir $fileName
  $relPath  = "docs/changelogs/$day/$fileName"

  $commit  = (Invoke-Git rev-parse --short HEAD | Select-Object -First 1).Trim()
  $subject = (Invoke-Git log -1 --format=%s | Select-Object -First 1).Trim()
  $files   = Invoke-Git diff-tree --no-commit-id --name-status -r HEAD

  $md = @(
    "# $counter. $Summary"
    ''
    "- **Date:** $day $time"
    "- **Branch:** $branch"
    "- **Commit:** $commit - $subject"
    ''
    '## What changed'
    ''
    $Description
  )
  if ($Details) { $md += @('', $Details) }
  $md += @('', '## Files', '', '```')
  $md += $files
  $md += @('```', '')
  $mdText = ($md -join "`n")

  # changelog.json: { "<date>": [ { entries } ], ... }, oldest date first.
  $jsonPath = Join-Path $baseDir 'changelog.json'
  $report = [ordered]@{}
  if (Test-Path $jsonPath) {
    $raw = [IO.File]::ReadAllText($jsonPath, $utf8)
    if ($raw.Trim()) {
      $parsed = $raw | ConvertFrom-Json
      foreach ($p in $parsed.PSObject.Properties) { $report[$p.Name] = @($p.Value) }
    }
  }
  $entry = [ordered]@{
    counter     = $counter
    time        = $time
    branch      = $branch
    commit      = $commit
    summary     = $Summary
    description = $Description
    file        = $relPath
  }
  if ($report.Contains($day)) { $report[$day] = @($report[$day]) + $entry }
  else                        { $report[$day] = @($entry) }
  $jsonText = ($report | ConvertTo-Json -Depth 6)
  # Windows PowerShell escapes these; turn them back so the file reads plainly.
  $jsonText = $jsonText -replace '\\u0026', '&' -replace '\\u0027', "'" -replace '\\u003c', '<' -replace '\\u003e', '>'
  $jsonText += "`n"

  if ($DryRun) {
    Write-Output "[dry run] would write $relPath :"
    Write-Output $mdText
    Write-Output "[dry run] would write docs/changelogs/changelog.json :"
    Write-Output $jsonText
  } else {
    New-Item -ItemType Directory -Force $dayDir | Out-Null
    [IO.File]::WriteAllText($filePath, $mdText, $utf8)
    [IO.File]::WriteAllText($jsonPath, $jsonText, $utf8)
    Invoke-Git add -- $relPath 'docs/changelogs/changelog.json' | Out-Null
    Invoke-Git commit -m "Changelog: $Summary" -- $relPath 'docs/changelogs/changelog.json' | Out-Null
    Write-Output "Changelog written: $relPath"
  }
}

if ($NoPush) { Write-Output 'Skipping push (-NoPush).'; exit 0 }

if ($DryRun) {
  Write-Output "[dry run] would run: git push -u origin $branch"
} else {
  & git push -u origin $branch
  if ($LASTEXITCODE -ne 0) { throw "git push failed for branch $branch" }
  Write-Output "Pushed $branch to origin."
}
