# usage: smoke.ps1 -Stage <dir with release/> -Binaries <dir> -Dist <dir> -Version <version> -Repo <owner/name>
param(
  [Parameter(Mandatory)][string]$Stage,
  [Parameter(Mandatory)][string]$Binaries,
  [Parameter(Mandatory)][string]$Dist,
  [Parameter(Mandatory)][string]$Version,
  [Parameter(Mandatory)][string]$Repo
)
$ErrorActionPreference = 'Stop'

throw 'smoke: deliberate failure'
$bun = (Get-Command bun).Source
$pwshExe = (Get-Command pwsh).Source
$system = [Environment]::GetFolderPath('System')
$powershellExe = Join-Path $system 'WindowsPowerShell\v1.0\powershell.exe'
$env:Path = (@($system, $env:SystemRoot, (Split-Path $powershellExe), (Split-Path $pwshExe)) -join ';')
foreach ($tool in 'bun', 'cargo', 'node') {
  if (Get-Command $tool -ErrorAction SilentlyContinue) { throw "smoke: $tool is on the smoke test's PATH" }
}

$parts = $Version.Split('.')
$next = ($parts[0..1] + ([int]$parts[2] + 1)) -join '.'
$broken = ($parts[0..1] + ([int]$parts[2] + 2)) -join '.'
$work = Join-Path ([IO.Path]::GetTempPath()) ('pico-smoke-' + [IO.Path]::GetRandomFileName())
New-Item -ItemType Directory -Path $work | Out-Null
$Stage = (Resolve-Path -LiteralPath $Stage).Path
$Binaries = (Resolve-Path -LiteralPath $Binaries).Path
$Dist = (Resolve-Path -LiteralPath $Dist).Path
$result = Join-Path $work 'result.txt'
$homes = @()

function Fail($message) { throw "smoke: $message" }

# Starts a program that writes straight to this process's console. A pipeline that reads a program's output
# would never see the end of it while pico's daemon runs (#508).
function Spawn($exe, [string[]]$arguments) {
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $exe
  $info.Arguments = ($arguments | ForEach-Object { '"' + $_.Replace('"', '\"') + '"' }) -join ' '
  $info.UseShellExecute = $false
  $process = [Diagnostics.Process]::Start($info)
  $process.WaitForExit()
  $process.ExitCode
}

function Pico($home_, [string[]]$arguments) {
  Spawn (Join-Path $home_ 'bin\pico.exe') (@('--home', $home_) + $arguments)
}

function Pico-Ok($home_, $command) {
  if ((Pico $home_ $command) -ne 0) { Fail "pico $command failed" }
}

function Running($home_) {
  $text = (& (Join-Path $home_ 'bin\pico.exe') --home $home_ status 2>&1 | ForEach-Object { "$_" }) -join "`n"
  if ($LASTEXITCODE -ne 0) { return $null }
  Write-Host $text
  if ($text -match '(?m)^running: (\S+)') { return $Matches[1] }
  return $null
}

function Expect-Running($home_, $expected) {
  $actual = Running $home_
  if ($actual -ne $expected) { Fail "pico runs $actual, not $expected" }
}

function Expect-Stopped($home_) {
  if ($null -ne (Running $home_)) { Fail 'pico still runs after stop' }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  do {
    $left = @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($home_, [StringComparison]::OrdinalIgnoreCase) })
    if ($left.Count -eq 0) { break }
    Start-Sleep -Milliseconds 250
  } while ($clock.Elapsed.TotalSeconds -lt 30)
  if ($left.Count -ne 0) { Fail "processes of $home_ are still running 30 s after stop: $($left.Name -join ', ')" }
  if ($clock.Elapsed.TotalSeconds -gt 0.5) { Write-Host "processes of the home took $([int]$clock.Elapsed.TotalMilliseconds) ms to exit after stop" }
}

function Package($version, $out) {
  Set-Content -LiteralPath (Join-Path $Stage 'release\release.json') -Value ('{"version":"' + $version + '"}') -Encoding ascii
  & $bun (Join-Path $PSScriptRoot '..\release-package.ts') --target windows-x64 --stage $Stage --binaries $Binaries --version $version --repo $Repo --out $out
  if ($LASTEXITCODE -ne 0) { Fail "could not package $version" }
}

$child = @'
try { Get-Content -Raw -LiteralPath $env:SMOKE_INSTALL | iex; $r = 'installed' } catch { $r = 'refused: ' + $_.Exception.Message }
Set-Content -LiteralPath $env:SMOKE_RESULT -Value ($r + "`nsession open") -Encoding ascii
'@
$encodedChild = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child))

function Install($shellExe, $home_, $package) {
  Remove-Item -LiteralPath $result -ErrorAction SilentlyContinue
  $env:PICO_HOME = $home_
  $env:PICO_RELEASE_URL = ([Uri]$package).AbsoluteUri.TrimEnd('/')
  $env:SMOKE_INSTALL = Join-Path $package 'install.ps1'
  $env:SMOKE_RESULT = $result
  $modulePath = $env:PSModulePath
  if ($shellExe -eq $powershellExe) { Remove-Item Env:PSModulePath }
  $null = Spawn $shellExe @('-NoProfile', '-OutputFormat', 'Text', '-EncodedCommand', $encodedChild)
  $env:PSModulePath = $modulePath
  Remove-Item Env:PICO_HOME, Env:PICO_RELEASE_URL, Env:SMOKE_INSTALL, Env:SMOKE_RESULT
  if (-not (Test-Path -LiteralPath $result)) { Fail 'the calling session did not stay open' }
  $lines = Get-Content -LiteralPath $result
  if ($lines[1] -ne 'session open') { Fail 'the calling session did not stay open' }
  return $lines[0]
}

function Expect-Installed($shellExe, $home_, $package, $version) {
  $outcome = Install $shellExe $home_ $package
  if ($outcome -ne 'installed') { Fail "installing $version failed: $outcome" }
  Expect-Running $home_ $version
}

function Expect-Refused($shellExe, $home_, $package, $expectedText) {
  $outcome = Install $shellExe $home_ $package
  if (-not $outcome.StartsWith('refused: ') -or -not $outcome.Contains($expectedText)) { Fail "expected a refusal naming '$expectedText', got: $outcome" }
}

function Hashes($home_) {
  (Get-FileHash -Algorithm SHA256 (Join-Path $home_ 'bin\pico.exe'), (Join-Path $home_ 'bin\pico-launcher.exe') | ForEach-Object Hash) -join ','
}

function Changed-Copy($package, $out) {
  Copy-Item -LiteralPath $package -Destination $out -Recurse
  $archive = Get-ChildItem -LiteralPath $out -Filter '*.tar.gz' | Select-Object -First 1
  $stream = [IO.File]::Open($archive.FullName, 'Open', 'ReadWrite')
  try {
    $stream.Position = 100
    $byte = $stream.ReadByte()
    $stream.Position = 100
    $stream.WriteByte(($byte + 1) % 256)
  } finally { $stream.Dispose() }
}

function Expect-Page($home_) {
  $current = Get-Content -Raw -LiteralPath (Join-Path $home_ 'page\current.json') | ConvertFrom-Json
  $page = Join-Path $home_ "page\$($current.page)"
  $listing = Get-Content -Raw -LiteralPath (Join-Path $page 'page.json') | ConvertFrom-Json
  $files = @($listing.shells.desktop)
  if (-not ($files | Where-Object { $_.path -eq 'index.html' })) { Fail 'the page built has no desktop index.html' }
  foreach ($file in $files) {
    $path = Join-Path (Join-Path $page 'desktop') $file.path
    if (-not (Test-Path -LiteralPath $path)) { Fail "the page lists $($file.path), which is not in the home" }
    if ((Get-Item -LiteralPath $path).Length -ne $file.size) { Fail "$($file.path) of the page has another size than the page lists" }
  }
  Write-Host "page $($current.page) has $($files.Count) desktop files"
}

$packages = Join-Path $work 'packages'
try {
  Write-Host "== package $next and $broken, which are only built here and never published"
  Package $next (Join-Path $packages 'next')
  Remove-Item -LiteralPath (Join-Path $Stage 'release\pico-runtime.exe')
  Package $broken (Join-Path $packages 'broken')
  Changed-Copy (Join-Path $packages 'next') (Join-Path $packages 'changed')
  Copy-Item -LiteralPath $Dist -Destination (Join-Path $packages 'first') -Recurse

  $first = Join-Path $packages 'first'
  $homeA = Join-Path $work 'home 5.1'
  $homeB = Join-Path $work "it's pwsh home"
  $homes = @($homeA, $homeB)

  foreach ($case in @(@{ shell = $powershellExe; home = $homeA; name = 'Windows PowerShell 5.1' }, @{ shell = $pwshExe; home = $homeB; name = 'pwsh' })) {
    $shellExe = $case.shell
    $home_ = $case.home
    Write-Host "== $($case.name): install $Version into an empty home"
    Expect-Installed $shellExe $home_ $first $Version
    Expect-Page $home_

    Write-Host "== $($case.name): stop, then start again"
    Pico-Ok $home_ 'stop'
    Expect-Stopped $home_
    Pico-Ok $home_ 'start'
    Expect-Running $home_ $Version

    Write-Host "== $($case.name): install $Version again over the running $Version"
    Expect-Installed $shellExe $home_ $first $Version

    Write-Host "== $($case.name): a package with one changed byte is refused and $Version keeps running"
    $before = Hashes $home_
    Expect-Refused $shellExe $home_ (Join-Path $packages 'changed') 'has sha256'
    Expect-Running $home_ $Version
    if ((Hashes $home_) -ne $before) { Fail 'the refused package changed the binaries' }

    Write-Host "== $($case.name): upgrade to $next over the running $Version"
    Expect-Installed $shellExe $home_ (Join-Path $packages 'next') $next

    Write-Host "== $($case.name): $broken fails after pico was stopped, and $next keeps running with its binaries"
    $before = Hashes $home_
    Expect-Refused $shellExe $home_ (Join-Path $packages 'broken') 'could not stage'
    Expect-Running $home_ $next
    if ((Hashes $home_) -ne $before) { Fail 'the failed upgrade did not put the old binaries back' }
    if (Get-ChildItem -LiteralPath $home_ -Force -Filter '.install-*') { Fail 'an installer left its temporary directory in the home' }

    Write-Host "== $($case.name): stop"
    Pico-Ok $home_ 'stop'
    Expect-Stopped $home_
  }
} finally {
  foreach ($home_ in $homes) {
    if (Test-Path -LiteralPath (Join-Path $home_ 'bin\pico.exe')) { $null = Pico $home_ 'stop' }
  }
}
$global:LASTEXITCODE = 0
