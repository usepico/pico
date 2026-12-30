# usage: smoke.ps1 -Stage <dir with release/> -Binaries <dir> -Dist <dir> -Version <version> -Repo <owner/name>
param(
  [Parameter(Mandatory)][string]$Stage,
  [Parameter(Mandatory)][string]$Binaries,
  [Parameter(Mandatory)][string]$Dist,
  [Parameter(Mandatory)][string]$Version,
  [Parameter(Mandatory)][string]$Repo
)
$ErrorActionPreference = 'Stop'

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
$hung = ($parts[0..1] + ([int]$parts[2] + 3)) -join '.'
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

function FileHashes($dir) {
  (Get-FileHash -Algorithm SHA256 (Join-Path $dir 'pico.exe'), (Join-Path $dir 'pico-launcher.exe') | ForEach-Object Hash) -join ','
}

# Every version gets binaries of its own bytes, so that the installer really replaces and restores them. Bytes
# appended to an executable are never run.
function Package($version, $out) {
  $bin = Join-Path $work "bin-$version"
  Copy-Item -LiteralPath $Binaries -Destination $bin -Recurse
  foreach ($name in 'pico.exe', 'pico-launcher.exe') {
    $file = Join-Path $bin $name
    $stream = [IO.File]::Open($file, 'Append')
    try { $bytes = [Text.Encoding]::ASCII.GetBytes("`n# $version"); $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
  }
  Set-Content -LiteralPath (Join-Path $Stage 'release\release.json') -Value ('{"version":"' + $version + '"}') -Encoding ascii
  & $bun (Join-Path $PSScriptRoot '..\release-package.ts') --target windows-x64 --stage $Stage --binaries $bin --version $version --repo $Repo --out $out | Out-Host
  if ($LASTEXITCODE -ne 0) { Fail "could not package $version" }
  FileHashes $bin
}

$serverScript = Join-Path $work 'serve.ts'
Set-Content -LiteralPath $serverScript -Encoding ascii -Value @'
const [root, portFile] = Bun.argv.slice(2)
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  fetch: (request) => new Response(Bun.file(root + decodeURIComponent(new URL(request.url).pathname)), { headers: { 'content-type': 'application/octet-stream' } }),
})
await Bun.write(portFile, String(server.port))
'@

# The session is in strict mode and starts without LASTEXITCODE, as a fresh window does. With SMOKE_HTTP it runs the
# command the user runs.
$child = @'
Set-StrictMode -Version Latest
$had = [bool](Get-Variable -Name LASTEXITCODE -Scope Global -ErrorAction SilentlyContinue)
try {
  if ($env:SMOKE_HTTP) { $url = $env:SMOKE_HTTP; irm "$url/install.ps1" | iex } else { Get-Content -Raw -LiteralPath $env:SMOKE_INSTALL | iex }
  $r = 'installed'
} catch { $r = 'refused: ' + $_.Exception.Message }
$has = [bool](Get-Variable -Name LASTEXITCODE -Scope Global -ErrorAction SilentlyContinue)
Set-Content -LiteralPath $env:SMOKE_RESULT -Value ($r, 'session open', "lastexit before=$had after=$has" -join "`n") -Encoding ascii
'@
$encodedChild = [Convert]::ToBase64String([Text.Encoding]::Unicode.GetBytes($child))

function Install($shellExe, $home_, $package, [switch]$Http) {
  Remove-Item -LiteralPath $result -ErrorAction SilentlyContinue
  $env:PICO_HOME = $home_
  $env:PICO_RELEASE_URL = ([Uri]$package).AbsoluteUri.TrimEnd('/')
  if ($Http) {
    $env:PICO_RELEASE_URL = "$serverUrl/$(Split-Path $package -Leaf)"
    $env:SMOKE_HTTP = $env:PICO_RELEASE_URL
  }
  $env:SMOKE_INSTALL = Join-Path $package 'install.ps1'
  $env:SMOKE_RESULT = $result
  $modulePath = $env:PSModulePath
  if ($shellExe -eq $powershellExe) { Remove-Item Env:PSModulePath }
  $null = Spawn $shellExe @('-NoProfile', '-OutputFormat', 'Text', '-EncodedCommand', $encodedChild)
  $env:PSModulePath = $modulePath
  Remove-Item Env:PICO_HOME, Env:PICO_RELEASE_URL, Env:SMOKE_INSTALL, Env:SMOKE_RESULT, Env:SMOKE_HTTP -ErrorAction SilentlyContinue
  if (-not (Test-Path -LiteralPath $result)) { Fail 'the calling session did not stay open' }
  $lines = Get-Content -LiteralPath $result
  if ($lines[1] -ne 'session open') { Fail 'the calling session did not stay open' }
  if ($lines[2] -ne 'lastexit before=False after=False') { Fail "the installer changed LASTEXITCODE in the calling session: $($lines[2])" }
  return $lines[0]
}

function Expect-Installed($shellExe, $home_, $package, $version, [switch]$Http) {
  $outcome = Install $shellExe $home_ $package -Http:$Http
  if ($outcome -ne 'installed') { Fail "installing $version failed: $outcome" }
  Expect-Running $home_ $version
}

function Expect-Refused($shellExe, $home_, $package, $expectedText) {
  $outcome = Install $shellExe $home_ $package
  if (-not $outcome.StartsWith('refused: ') -or -not $outcome.Contains($expectedText)) { Fail "expected a refusal naming '$expectedText', got: $outcome" }
}

function Hashes($home_) { FileHashes (Join-Path $home_ 'bin') }

function Expect-Hashes($home_, $expected, $what) {
  $actual = Hashes $home_
  if ($actual -ne $expected) { Fail "$what`: the binaries in the home have hashes $actual, expected $expected" }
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
$server = $null
try {
  Write-Host "== package $next, $hung and $broken, which are only built here and never published"
  $hashesNext = Package $next (Join-Path $packages 'next')
  # $hung answers the version check and hangs on every other command, `pico stop` included, as a release can.
  $entry = Join-Path $Stage 'release\packages\runtime\src\main.ts'
  $realEntry = Get-Content -Raw -LiteralPath $entry
  Set-Content -LiteralPath $entry -Encoding ascii -Value ('if (process.argv.includes("version")) console.log("' + $hung + '"); else setInterval(() => {}, 1000)')
  try { $null = Package $hung (Join-Path $packages 'hung') } finally { Set-Content -LiteralPath $entry -Encoding ascii -Value $realEntry }
  Remove-Item -LiteralPath (Join-Path $Stage 'release\pico-runtime.exe')
  $null = Package $broken (Join-Path $packages 'broken')
  $hashesFirst = FileHashes $Binaries
  if ($hashesFirst -eq $hashesNext) { Fail "$next has the binaries of $Version" }
  Changed-Copy (Join-Path $packages 'next') (Join-Path $packages 'changed')
  Copy-Item -LiteralPath $Dist -Destination (Join-Path $packages 'first') -Recurse

  $first = Join-Path $packages 'first'
  $portFile = Join-Path $work 'port.txt'
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $bun
  $info.Arguments = '"' + $serverScript + '" "' + $packages + '" "' + $portFile + '"'
  $info.UseShellExecute = $false
  $server = [Diagnostics.Process]::Start($info)
  for ($try = 0; -not (Test-Path -LiteralPath $portFile) -and $try -lt 100; $try++) { Start-Sleep -Milliseconds 100 }
  if (-not (Test-Path -LiteralPath $portFile)) { Fail 'the local web server did not start' }
  $serverUrl = 'http://127.0.0.1:' + (Get-Content -Raw -LiteralPath $portFile).Trim()
  $homeA = Join-Path $work 'home 5.1'
  $homeB = Join-Path $work "it's pwsh home"
  $homes = @($homeA, $homeB)

  foreach ($case in @(@{ shell = $powershellExe; home = $homeA; name = 'Windows PowerShell 5.1' }, @{ shell = $pwshExe; home = $homeB; name = 'pwsh'; hang = $true })) {
    $shellExe = $case.shell
    $home_ = $case.home
    Write-Host "== $($case.name): irm $serverUrl/first/install.ps1 | iex installs $Version into an empty home"
    Expect-Installed $shellExe $home_ $first $Version -Http
    Expect-Hashes $home_ $hashesFirst "installing $Version"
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
    Expect-Hashes $home_ $hashesNext "upgrading to $next"

    Write-Host "== $($case.name): $broken fails after pico was stopped, and $next keeps running with its binaries"
    Expect-Refused $shellExe $home_ (Join-Path $packages 'broken') 'could not stage'
    Expect-Running $home_ $next
    Expect-Hashes $home_ $hashesNext "the failed upgrade to $broken"
    if (Get-ChildItem -LiteralPath $home_ -Force -Filter '.install-*') { Fail 'an installer left its temporary directory in the home' }

    # The wait for the daemon that never answers is two minutes, so only one shell runs it.
    if ($case.hang) {
      Write-Host "== $($case.name): $hung stages and hangs on every command, and the $next binaries come back with the hung pico stopped"
      Expect-Refused $shellExe $home_ (Join-Path $packages 'hung') 'pico did not start'
      Expect-Hashes $home_ $hashesNext "the upgrade to $hung that hangs"
      $after = Running $home_
      if (-not $after -or $after -eq $hung) { Fail "pico runs $after after the recovery, not the version it had" }
      if (Get-ChildItem -LiteralPath $home_ -Force -Filter '.install-*') { Fail 'an installer left its temporary directory in the home' }
    }

    Write-Host "== $($case.name): stop"
    Pico-Ok $home_ 'stop'
    Expect-Stopped $home_
  }
} finally {
  if ($server -and -not $server.HasExited) { $server.Kill() }
  foreach ($home_ in $homes) {
    if (Test-Path -LiteralPath (Join-Path $home_ 'bin\pico.exe')) { $null = Pico $home_ 'stop' }
  }
}
$global:LASTEXITCODE = 0
