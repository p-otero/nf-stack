# powershell -NoProfile -File blood/cli/fixtures/compare-console.ps1 <nf.exe> <new folder>
# What both versions answer with a console as standard input, a file another program holds, one
# nobody may write and one with two names, which `compare-tests.mjs` cannot set up.
param([Parameter(Mandatory)] $exe, [Parameter(Mandatory)] $base)
$root = (Resolve-Path "$PSScriptRoot\..\..\..").Path
$exe = (Resolve-Path $exe).Path
$ErrorActionPreference = "Stop"
$env:NODE_NO_WARNINGS = "1"
$env:NF_OFFLINE = "1"
$lines = @(
  "init --name lamp --prefix T",
  "task add --title a --goal g --acceptance x",
  "attempt start T-001 --kind implementation --mechanism delegate_task --provider pi --model m",
  "attempt report T-001-A1 --kind result",
  "attempt report T-001-A1 --kind result --check 1=seen",
  "policy check",
  "question ask --thread t --title x --context -",
  "HOLD clean --keep-boards 0 --yes",
  "HOLD clean --keep-boards 0 --yes --json",
  "FOLDER t3 init",
  "READONLY t3 init",
  "LINKED t3 init",
  "OUT board --json-only --out kept.json",
  "INPUT policy check",
  "INPUT policy propose --init --reorder",
  "INPUT policy propose --reorder",
  "KEEP policy apply",
  "KEEP policy propose"
)
$catalog = '{"parentThreadId":"t","inheritedProviderInstanceId":"pi","inheritedModel":"small/model","inheritedOptions":[],"runtimeMode":"full-access","interactionMode":"default","providers":[{"providerInstanceId":"pi","driverKind":"pi","displayName":"pi","omittedModels":0,"canRunChildTask":true,"canRunCrossProviderChildTask":true,"constraints":[],"models":[{"id":"small/model","label":"small","options":[]}]}]}'
$told = @{}
foreach ($side in "ts", "blood") {
  $at = Join-Path $base $side
  New-Item -ItemType Directory -Force "$at\repo", "$at\home\boards" | Out-Null
  git -C "$at\repo" init -q
  $env:NF_HOME = "$at\home"
  $command = if ($side -eq "ts") { "node `"$root\packages\cli\bin\nf.js`"" } else { "`"$exe`"" }
  $told[$side] = foreach ($line in $lines) {
    $held = $null
    $words = $line -creplace "^[A-Z]+ ", ""
    $file = "$at\repo\t3.json"
    if ($line -clike "HOLD *") {
      $board = "$at\home\boards\lamp-20260110T000000Z.html"
      Set-Content $board "x"
      $held = [IO.File]::Open($board, "Open", "Read", "None")
    }
    if ($line -clike "FOLDER *") { New-Item -ItemType Directory $file | Out-Null }
    if ($line -clike "READONLY *") {
      Remove-Item $file
      Set-Content $file "{}"
      (Get-Item $file).IsReadOnly = $true
    }
    if ($line -clike "LINKED *") {
      Remove-Item $file -Force
      Set-Content "$at\repo\twin.json" "{}"
      New-Item -ItemType HardLink $file -Target "$at\repo\twin.json" | Out-Null
    }
    if ($line -clike "OUT *") {
      Set-Content "$at\repo\kept.json" "{}"
      (Get-Item "$at\repo\kept.json").IsReadOnly = $true
    }
    if ($line -clike "KEEP *") { Get-ChildItem "$at\home\policy*" | ForEach-Object { $_.IsReadOnly = $true } }
    $given = if ($line -cmatch "^(INPUT|KEEP) ") { Set-Content "$at\catalog" $catalog; "`"$at\catalog`"" } else { "CON" }
    $run = Start-Process cmd.exe "/s /c `"$command $words <$given >`"$at\out`" 2>`"$at\err`"`"" -WindowStyle Hidden -PassThru -WorkingDirectory "$at\repo"
    $null = $run.Handle
    if (-not $run.WaitForExit(30000)) { taskkill /T /F /PID $run.Id | Out-Null }
    if ($held) { $held.Close() }
    $text = "$($run.ExitCode) $(Get-Content -Raw "$at\out")$(Get-Content -Raw "$at\err")".Trim()
    if ($line -clike "LINKED *") { $text += " | twin $(Get-Content -Raw "$at\repo\twin.json")" }
    $text = $text -replace "\d{8}T\d{6}Z", "<stamp>"
    $text.Replace($at, "<at>").Replace($at.Replace("\", "/"), "<at>").Replace($at.Replace("\", "\\"), "<at>")
  }
}
$equal = 0
for ($i = 0; $i -lt $lines.Count; $i++) {
  if ($told.ts[$i] -ceq $told.blood[$i]) { $equal++; "same      $($lines[$i]) | $($told.ts[$i])" }
  else { "DIFFERENT $($lines[$i])`n  ts    $($told.ts[$i])`n  blood $($told.blood[$i])" }
}
"$equal of $($lines.Count) answers equal"
if ($equal -ne $lines.Count) { exit 1 }
