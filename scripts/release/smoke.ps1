# usage: smoke.ps1 -Stage <dir with release/ and app/> -Binaries <dir> -Dist <dir> -Version <version> -Repo <owner/name>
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
$updated = ($parts[0..1] + ([int]$parts[2] + 2)) -join '.'
$broken = ($parts[0..1] + ([int]$parts[2] + 3)) -join '.'
$hung = ($parts[0..1] + ([int]$parts[2] + 4)) -join '.'
$work = Join-Path ([IO.Path]::GetTempPath()) ('pico-smoke-' + [IO.Path]::GetRandomFileName())
New-Item -ItemType Directory -Path $work | Out-Null
$Stage = (Resolve-Path -LiteralPath $Stage).Path
$Binaries = (Resolve-Path -LiteralPath $Binaries).Path
$Dist = (Resolve-Path -LiteralPath $Dist).Path
$requestLog = Join-Path $work 'requests.log'
$result = Join-Path $work 'result.txt'
$installed = Join-Path $work 'install.txt'
$homes = @()
$desktop = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..\..\plugins\ui\desktop\scripts')).Path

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
  Spawn (Join-Path $home_ 'bin\usepico.exe') (@('--home', $home_) + $arguments)
}

function Pico-Ok($home_, $command) {
  if ((Pico $home_ $command) -ne 0) { Fail "pico $command failed" }
}

function Running($home_) {
  $text = (& (Join-Path $home_ 'bin\usepico.exe') --home $home_ status 2>&1 | ForEach-Object { "$_" }) -join "`n"
  if ($LASTEXITCODE -ne 0) { return $null }
  Write-Host $text
  if ($text -match '(?m)^running: (\S+)') { return $Matches[1] }
  return $null
}

function Launcher-Pid($home_) {
  $text = (& (Join-Path $home_ 'bin\usepico.exe') --home $home_ status 2>&1 | ForEach-Object { "$_" }) -join "`n"
  if ($text -match '(?m)^launcher: pid (\d+)') { return $Matches[1] }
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

function Open-App($home_, $version, [string[]]$extra = @()) {
  $code = Spawn $bun (@((Join-Path $desktop 'smoke-app.ts'), '--exe', (Join-Path $home_ 'app\pico.exe'), '--home', $home_, '--version', $version, '--path', $env:Path) + $extra)
  if ($code -ne 0) { Fail "the app of $home_ did not open as $version" }
}

function App-Processes($home_) {
  $prefix = (Join-Path $home_ 'app') + '\'
  @(Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) })
}

function Close-Window($home_) {
  foreach ($each in @(App-Processes $home_ | Where-Object { $_.CommandLine -notmatch '--type=' })) {
    Stop-Process -Id $each.ProcessId -Force -ErrorAction SilentlyContinue
  }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  while ((App-Processes $home_).Count -gt 0 -and $clock.Elapsed.TotalSeconds -lt 30) { Start-Sleep -Milliseconds 250 }
  if ((App-Processes $home_).Count -gt 0) { Fail "the app of $home_ is still running 30 s after it was closed" }
}

# Runs the command that install.ps1 printed, with --background and --user-data-dir added, in a new shell, and waits for the app of the home.
function Open-Printed($shellExe, $home_, $printed, $userData) {
  $code = Spawn $shellExe @('-NoProfile', '-Command', "$printed --background --user-data-dir=$userData")
  if ($code -ne 0) { Fail "the printed command failed: $printed" }
  $clock = [Diagnostics.Stopwatch]::StartNew()
  do {
    $main = @(App-Processes $home_ | Where-Object { $_.CommandLine -notmatch '--type=' -and $_.CommandLine.Contains("--user-data-dir=$userData") })
    if ($main.Count -gt 0) { break }
    Start-Sleep -Milliseconds 250
  } while ($clock.Elapsed.TotalSeconds -lt 60)
  if ($main.Count -eq 0) { Fail "the printed command did not open the app: $printed" }
  if (-not $main[0].CommandLine.Contains($home_)) { Fail "the app was not opened for $home_`: $($main[0].CommandLine)" }
  # The window is connected when a process of the app holds an established connection to the port in the home's server.json.
  $port = $null
  $connected = @()
  $clock = [Diagnostics.Stopwatch]::StartNew()
  do {
    if (-not $port) {
      $serverFile = Join-Path $home_ 'data\@usepico\server\server.json'
      if (Test-Path -LiteralPath $serverFile) { $port = (Get-Content -Raw -LiteralPath $serverFile | ConvertFrom-Json).port }
    }
    if ($port) {
      $ids = @(App-Processes $home_ | ForEach-Object ProcessId)
      $connected = @(Get-NetTCPConnection -State Established -RemotePort $port -ErrorAction SilentlyContinue | Where-Object { $ids -contains $_.OwningProcess })
    }
    if ($connected.Count -gt 0) { break }
    Start-Sleep -Milliseconds 250
  } while ($clock.Elapsed.TotalSeconds -lt 60)
  if ($connected.Count -eq 0) { Fail "the window opened by the printed command holds no connection to the daemon of $home_ on port $port" }
  Write-Host "the window opened by the printed command is connected to the daemon of $home_ on port $port"
  # A directory that a running program has files open in cannot be renamed on Windows, which is what keeps an upgrade from replacing the app under the window.
  $app = Join-Path $home_ 'app'
  $renamed = Join-Path $home_ 'app-renamed'
  $moved = $true
  try { [IO.Directory]::Move($app, $renamed) } catch { $moved = $false }
  if ($moved) { Fail "the app of $home_ was renamed while its window was open" }
  if (-not (Test-Path -LiteralPath (Join-Path $app 'pico.exe')) -or (Test-Path -LiteralPath $renamed)) { Fail "the failed rename left $app in pieces" }
  Write-Host "renaming $app failed while its window was open, and left it whole"
}

function FileHashes($dir) {
  (Get-FileHash -Algorithm SHA256 (Join-Path $dir 'usepico.exe'), (Join-Path $dir 'pico-launcher.exe') | ForEach-Object Hash) -join ','
}

# Every version gets binaries of its own bytes, so that the installer really replaces and restores them. Bytes
# appended to an executable are never run. -Archive packs what install.ps1 reads, -Blob what `usepico update` reads.
function Package($version, $out, [switch]$Archive, [switch]$Blob) {
  $bin = Join-Path $work "bin-$version"
  Copy-Item -LiteralPath $Binaries -Destination $bin -Recurse
  foreach ($name in 'usepico.exe', 'pico-launcher.exe') {
    $file = Join-Path $bin $name
    $stream = [IO.File]::Open($file, 'Append')
    try { $bytes = [Text.Encoding]::ASCII.GetBytes("`n# $version"); $stream.Write($bytes, 0, $bytes.Length) } finally { $stream.Dispose() }
  }
  Set-Content -LiteralPath (Join-Path $Stage 'release\release.json') -Value ('{"version":"' + $version + '"}') -Encoding ascii
  & $bun (Join-Path $desktop 'package-app.ts') --platform win32 --version $version --out (Join-Path $Stage 'app') | Out-Host
  if ($LASTEXITCODE -ne 0) { Fail "could not package the app of $version" }
  if ($Archive) {
    & $bun (Join-Path $PSScriptRoot '..\release-package.ts') --target windows-x64 --stage $Stage --binaries $bin --version $version --repo $Repo --out $out | Out-Host
    if ($LASTEXITCODE -ne 0) { Fail "could not package $version" }
  } else {
    # The blob packs the stage's bin\, which release-package.ts fills from $bin.
    New-Item -ItemType Directory -Path (Join-Path $Stage 'bin') -Force | Out-Null
    Copy-Item -LiteralPath (Join-Path $bin 'usepico.exe'), (Join-Path $bin 'pico-launcher.exe') -Destination (Join-Path $Stage 'bin') -Force
  }
  if ($Blob) {
    $served = Join-Path $packages "served\$version"
    & $bun (Join-Path $PSScriptRoot '..\release-blob.ts') --target windows-x64 --stage $Stage --version $version --out $served | Out-Host
    if ($LASTEXITCODE -ne 0) { Fail "could not pack the blob of $version" }
  }
  FileHashes $bin
}

$serverScript = Join-Path $work 'serve.ts'
Set-Content -LiteralPath $serverScript -Encoding ascii -Value @'
const [root, portFile, log] = Bun.argv.slice(2)
const { appendFileSync } = await import('node:fs')
const server = Bun.serve({
  hostname: '127.0.0.1',
  port: 0,
  async fetch(request) {
    const { pathname } = new URL(request.url)
    const wanted = request.headers.get('range')
    appendFileSync(log, pathname + ' ' + (wanted ?? '') + '\n')
    const file = Bun.file(root + decodeURIComponent(pathname))
    if (!(await file.exists())) return new Response('not found', { status: 404 })
    const range = /^bytes=(\d+)-(\d+)$/u.exec(wanted ?? '')
    if (range === null) return new Response(file, { headers: { 'content-type': 'application/octet-stream' } })
    const start = Number(range[1])
    const end = Math.min(Number(range[2]), file.size - 1)
    return new Response(file.slice(start, end + 1), { status: 206, headers: { 'content-range': 'bytes ' + start + '-' + end + '/' + file.size } })
  },
})
await Bun.write(portFile, String(server.port))
'@

# Makes the pointer name $version, which `Package` has put into served\<version>.
function Point-At($version) {
  $dir = Join-Path $packages 'served\update'
  New-Item -ItemType Directory -Path $dir -Force | Out-Null
  Set-Content -LiteralPath (Join-Path $dir 'version.json') -Value ('{"version":"' + $version + '"}') -Encoding ascii -NoNewline
  Set-Content -LiteralPath $requestLog -Value '' -Encoding ascii
}

# The session is in strict mode and starts without LASTEXITCODE, as a fresh window does. With SMOKE_HTTP it runs the
# command the user runs.
$child = @'
Set-StrictMode -Version Latest
# What the installer writes with Write-Host is kept in a file as well. A pipeline that reads the installer's output would never see the end of it while pico's daemon runs (#508).
function Write-Host { Add-Content -LiteralPath $env:SMOKE_SAID -Value ($args -join ' ') -Encoding ascii; Microsoft.PowerShell.Utility\Write-Host @args }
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
  Remove-Item -LiteralPath $result, $installed -ErrorAction SilentlyContinue
  $env:PICO_HOME = $home_
  $env:PICO_RELEASE_URL = ([Uri]$package).AbsoluteUri.TrimEnd('/')
  if ($Http) {
    $env:PICO_RELEASE_URL = "$serverUrl/$(Split-Path $package -Leaf)"
    $env:SMOKE_HTTP = $env:PICO_RELEASE_URL
  }
  $env:SMOKE_INSTALL = Join-Path $package 'install.ps1'
  $env:SMOKE_RESULT = $result
  $env:SMOKE_SAID = $installed
  $modulePath = $env:PSModulePath
  if ($shellExe -eq $powershellExe) { Remove-Item Env:PSModulePath }
  $null = Spawn $shellExe @('-NoProfile', '-OutputFormat', 'Text', '-EncodedCommand', $encodedChild)
  $env:PSModulePath = $modulePath
  Remove-Item Env:PICO_HOME, Env:PICO_RELEASE_URL, Env:SMOKE_INSTALL, Env:SMOKE_RESULT, Env:SMOKE_SAID, Env:SMOKE_HTTP -ErrorAction SilentlyContinue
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
    # The app is at the end of the archive.
    $at = $stream.Length - 100000
    $stream.Position = $at
    $byte = $stream.ReadByte()
    $stream.Position = $at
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
$model = $null
try {
  $modelUrlFile = Join-Path $work 'model-url'
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $bun
  $info.Arguments = '"' + (Join-Path $desktop '..\test\smoke-model.ts') + '" serve "' + $modelUrlFile + '"'
  $info.UseShellExecute = $false
  $model = [Diagnostics.Process]::Start($info)
  for ($try = 0; -not (Test-Path -LiteralPath $modelUrlFile) -and $try -lt 100; $try++) { Start-Sleep -Milliseconds 100 }
  if (-not (Test-Path -LiteralPath $modelUrlFile)) { Fail 'the fake model did not start' }
  $env:ANTHROPIC_BASE_URL = (Get-Content -Raw -LiteralPath $modelUrlFile).Trim()

  Write-Host '== the blob and the index rebuild bin, release and app as the archive holds them'
  & $bun (Join-Path $PSScriptRoot 'verify-blob.ts') --dist $Dist --version $Version --target windows-x64 | Out-Host
  if ($LASTEXITCODE -ne 0) { Fail 'the blob and the index do not rebuild the archive' }

  Write-Host "== package $next, $updated, $broken and $hung, which are only built here and never published"
  $hashesNext = Package $next (Join-Path $packages 'next') -Archive
  $hashesUpdated = Package $updated $null -Blob
  # $hung answers the version check and hangs on every other command, `usepico stop` included, as a release can.
  $entry = Join-Path $Stage 'release\packages\runtime\src\main.ts'
  $realEntry = Get-Content -Raw -LiteralPath $entry
  Set-Content -LiteralPath $entry -Encoding ascii -Value ('if (process.argv.includes("version")) console.log("' + $hung + '"); else setInterval(() => {}, 1000)')
  try { $null = Package $hung (Join-Path $packages 'hung') -Archive } finally { Set-Content -LiteralPath $entry -Encoding ascii -Value $realEntry }
  Remove-Item -LiteralPath (Join-Path $Stage 'release\pico-runtime.exe')
  $null = Package $broken (Join-Path $packages 'broken') -Archive -Blob
  $hashesFirst = FileHashes $Binaries
  if ($hashesFirst -eq $hashesNext) { Fail "$next has the binaries of $Version" }
  Changed-Copy (Join-Path $packages 'next') (Join-Path $packages 'changed')
  Copy-Item -LiteralPath $Dist -Destination (Join-Path $packages 'first') -Recurse

  $first = Join-Path $packages 'first'
  $portFile = Join-Path $work 'port.txt'
  $info = New-Object Diagnostics.ProcessStartInfo
  $info.FileName = $bun
  $info.Arguments = '"' + $serverScript + '" "' + $packages + '" "' + $portFile + '" "' + $requestLog + '"'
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
    $printed = @(Get-Content -LiteralPath $installed | Where-Object { $_ -like '  & *' })
    if ($printed.Count -ne 1 -or -not $printed[0].Contains("& '" + (Join-Path $home_ 'app\pico.exe').Replace("'", "''") + "' --home '" + $home_.Replace("'", "''") + "'")) { Fail "install.ps1 did not print the open command: $printed" }
    $printed = $printed[0].Trim()

    Write-Host "== $($case.name): pico calls the fake model, and the window shows its reply"
    Pico-Ok $home_ 'stop'
    Expect-Stopped $home_
    if ((Spawn $bun @((Join-Path $desktop '..\test\smoke-model.ts'), 'seed', $home_, (Join-Path $work 'agent.db'))) -ne 0) { Fail 'could not seed the fake model' }
    Pico-Ok $home_ 'start'
    Expect-Running $home_ $Version
    Open-App $home_ $Version @('--message', "hello from $Version")

    Write-Host "== $($case.name): stop, then start again"
    Pico-Ok $home_ 'stop'
    Expect-Stopped $home_
    Pico-Ok $home_ 'start'
    Expect-Running $home_ $Version
    Open-App $home_ $Version

    Write-Host "== $($case.name): install $Version again over the running $Version"
    Expect-Installed $shellExe $home_ $first $Version

    Write-Host "== $($case.name): a package with one changed byte is refused and $Version keeps running"
    $before = Hashes $home_
    Expect-Refused $shellExe $home_ (Join-Path $packages 'changed') 'has sha256'
    Expect-Running $home_ $Version
    if ((Hashes $home_) -ne $before) { Fail 'the refused package changed the binaries' }
    Open-App $home_ $Version

    Write-Host "== $($case.name): upgrade to $next over the running $Version"
    Expect-Installed $shellExe $home_ (Join-Path $packages 'next') $next
    Expect-Hashes $home_ $hashesNext "upgrading to $next"
    Open-App $home_ $next

    Write-Host "== $($case.name): the printed command opens the app for the home, and an upgrade refuses while that window is open"
    Open-Printed $shellExe $home_ $printed (Join-Path $work "open-data-$($case.name.Replace(' ', '-'))")
    Expect-Refused $shellExe $home_ (Join-Path $packages 'broken') 'window is open'
    Expect-Running $home_ $next
    Expect-Hashes $home_ $hashesNext "the upgrade refused for the open window"
    Close-Window $home_

    Write-Host "== $($case.name): a window that opens after the check keeps the app from being replaced, and $next keeps running with its app"
    $lock = [IO.File]::Open((Join-Path $home_ 'app\LICENSE'), 'Open', 'Read', 'None')
    try { Expect-Refused $shellExe $home_ (Join-Path $packages 'broken') 'could not move' } finally { $lock.Dispose() }
    Expect-Running $home_ $next
    Expect-Hashes $home_ $hashesNext "the upgrade whose app could not be replaced"
    Open-App $home_ $next

    Write-Host "== $($case.name): install $next again into a home that has pico but no app, as 2026.1230.0 left it"
    Remove-Item -LiteralPath (Join-Path $home_ 'app') -Recurse -Force
    Expect-Installed $shellExe $home_ (Join-Path $packages 'next') $next
    Open-App $home_ $next

    Write-Host "== $($case.name): $broken fails after pico was stopped, and $next keeps running with its binaries"
    Expect-Refused $shellExe $home_ (Join-Path $packages 'broken') 'could not stage'
    Expect-Running $home_ $next
    Expect-Hashes $home_ $hashesNext "the failed upgrade to $broken"
    Open-App $home_ $next
    if (Get-ChildItem -LiteralPath $home_ -Force -Filter '.install-*') { Fail 'an installer left its temporary directory in the home' }

    # `usepico start` waits through every failed start of the hung version before the launcher rolls it back, which takes minutes, so only one shell runs it.
    if ($case.hang) {
      Write-Host "== $($case.name): $hung stages and hangs on every command, and the $next binaries come back with the hung pico stopped"
      Expect-Refused $shellExe $home_ (Join-Path $packages 'hung') ", not $hung"
      Expect-Hashes $home_ $hashesNext "the upgrade to $hung that hangs"
      $after = Running $home_
      if (-not $after -or $after -eq $hung) { Fail "pico runs $after after the recovery, not the version it had" }
      # The launcher may roll a version that hung back to the one before $next; the app is the one of $next, which this installer put back.
      Open-App $home_ $next
      if (Get-ChildItem -LiteralPath $home_ -Force -Filter '.install-*') { Fail 'an installer left its temporary directory in the home' }
    }

    # `usepico update` does not depend on the shell that calls it, so one shell runs it: the one without the hung version.
    if (-not $case.hang) {
      Write-Host "== usepico update reaches $updated from the local server, beside the running pico, with both programs changed"
      $launcherOfBefore = Launcher-Pid $home_
      Point-At $updated
      $env:PICO_UPDATE_URL = "$serverUrl/served"
      try {
        if ((Pico $home_ @('update')) -ne 0) { Fail "usepico update to $updated failed" }
        Expect-Running $home_ $updated
        Expect-Hashes $home_ $hashesUpdated "updating to $updated"
        Open-App $home_ $updated
        if ((Launcher-Pid $home_) -eq $launcherOfBefore) { Fail "the launcher that runs is still the one from before the update" }
        $asked = Get-Content -LiteralPath $requestLog
        if (-not ($asked | Where-Object { $_ -like '*.blob bytes=*' })) { Fail "update did not ask the server for byte ranges of the blob: $asked" }
        if ($asked | Where-Object { $_ -like '*.tar.gz*' }) { Fail "update asked for the whole archive: $asked" }

        Write-Host "== an update to $broken, which pico cannot stage, puts the programs of $updated back and leaves pico running"
        Point-At $broken
        $launcherBefore = Launcher-Pid $home_
        if ((Pico $home_ @('update')) -eq 0) { Fail "an update to $broken, which cannot be staged, succeeded" }
        Expect-Running $home_ $updated
        Expect-Hashes $home_ $hashesUpdated "the refused update to $broken"
        if ((Launcher-Pid $home_) -ne $launcherBefore) { Fail 'the refused update restarted pico' }
        Open-App $home_ $updated
      } finally { Remove-Item Env:PICO_UPDATE_URL -ErrorAction SilentlyContinue }
    }

    Write-Host "== $($case.name): stop"
    Pico-Ok $home_ 'stop'
    Expect-Stopped $home_
  }
} finally {
  if ($server -and -not $server.HasExited) { $server.Kill() }
  if ($model -and -not $model.HasExited) { $model.Kill() }
  foreach ($home_ in $homes) { if (Test-Path -LiteralPath (Join-Path $home_ 'app')) { Close-Window $home_ } }
  foreach ($home_ in $homes) {
    if (Test-Path -LiteralPath (Join-Path $home_ 'bin\usepico.exe')) { $null = Pico $home_ 'stop' }
  }
}
$global:LASTEXITCODE = 0
