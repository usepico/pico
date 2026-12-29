& {
  $version = '@version@'
  $sha256 = '@sha256@'
  $repo = '@repo@'
  $asset = "pico-$version-windows-x64.tar.gz"
  $ErrorActionPreference = 'Continue'
  $savedExit = $global:LASTEXITCODE
  $savedTls = [Net.ServicePointManager]::SecurityProtocol
  $tmp = $null
  $home_ = $null
  $stopped = $false
  $finished = $false

  function Fail($message) { throw "pico install: $message" }

  function Quote($text) { "'" + $text.Replace("'", "''") + "'" }

  function Running-Version {
    $launcher = [IO.Path]::Combine($home_, 'bin', 'pico-launcher.exe')
    if (-not (Test-Path -LiteralPath $launcher)) { return '' }
    $text = (& $launcher status --home $home_ 2>&1 | ForEach-Object { "$_" }) -join "`n"
    if ($text -match '"running":"([^"]*)"') { return $Matches[1] }
    return ''
  }

  function Move-Retry($from, $to) {
    for ($try = 1; ; $try++) {
      try {
        Move-Item -LiteralPath $from -Destination $to -Force -ErrorAction Stop
        return
      } catch {
        if ($try -ge 20) { throw }
        Start-Sleep -Milliseconds 500
      }
    }
  }

  function Same-File($a, $b) {
    (Get-FileHash -LiteralPath $a -Algorithm SHA256).Hash -eq (Get-FileHash -LiteralPath $b -Algorithm SHA256).Hash
  }

  try {
    $arch = $env:PROCESSOR_ARCHITEW6432
    if (-not $arch) { $arch = $env:PROCESSOR_ARCHITECTURE }
    if ($arch -ne 'AMD64') { Fail "pico $version supports Windows on x64 only, not $(if ($arch) { $arch } else { 'this system' })" }
    $userHome = if ($env:USERPROFILE) { $env:USERPROFILE } else { $HOME }
    $home_ = $env:PICO_HOME
    $custom = [bool]$home_
    if (-not $custom) {
      if (-not $userHome) { Fail 'could not find a home: set PICO_HOME' }
      $home_ = Join-Path $userHome '.pico-next'
    }
    if (-not [IO.Path]::IsPathRooted($home_)) { $home_ = Join-Path $PWD.ProviderPath $home_ }
    $home_ = [IO.Path]::GetFullPath($home_)
    $base = $env:PICO_RELEASE_URL
    if (-not $base) { $base = "https://github.com/$repo/releases/download/$version" }
    $tar = [IO.Path]::Combine($env:SystemRoot, 'System32', 'tar.exe')
    if (-not (Test-Path -LiteralPath $tar)) { Fail "could not find $tar" }

    $probe = Join-Path ([IO.Path]::GetTempPath()) ('pico-link-' + [IO.Path]::GetRandomFileName())
    New-Item -ItemType Directory -Path "$probe-target" -ErrorAction SilentlyContinue | Out-Null
    $made = (& cmd.exe /d /c mklink /D $probe "$probe-target" 2>&1 | ForEach-Object { "$_" }) -join ' '
    $linked = $LASTEXITCODE -eq 0
    if (Test-Path -LiteralPath $probe) { [IO.Directory]::Delete($probe) }
    if (Test-Path -LiteralPath "$probe-target") { [IO.Directory]::Delete("$probe-target") }
    if (-not $linked) {
      Fail ('could not create a symbolic link, which pico needs. Turn on Developer Mode in Settings > System > For developers (Windows 10: Settings > Update & Security > For developers), then run this again (mklink said: ' + $made + ')')
    }

    New-Item -ItemType Directory -Path $home_ -Force -ErrorAction Stop | Out-Null
    $tmp = Join-Path $home_ ('.install-' + [IO.Path]::GetRandomFileName())
    New-Item -ItemType Directory -Path $tmp -ErrorAction Stop | Out-Null

    Write-Host "downloading pico $version"
    [Net.ServicePointManager]::SecurityProtocol = $savedTls -bor [Net.SecurityProtocolType]::Tls12
    $archive = Join-Path $tmp $asset
    try {
      (New-Object Net.WebClient).DownloadFile("$base/$asset", $archive)
    } catch {
      Fail "could not download $base/$asset"
    }
    $actual = (Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($actual -ne $sha256) { Fail "$asset has sha256 $actual, expected $sha256" }
    & $tar -xzf $archive -C $tmp
    if ($LASTEXITCODE -ne 0) { Fail "could not unpack $asset" }

    $bin = Join-Path $home_ 'bin'
    $names = 'pico.exe', 'pico-launcher.exe'
    $running = Running-Version
    $differs = $running -ne $version
    foreach ($name in $names) {
      $installed = Join-Path $bin $name
      if (-not (Test-Path -LiteralPath $installed) -or -not (Same-File $installed ([IO.Path]::Combine($tmp, 'bin', $name)))) { $differs = $true }
    }
    if ($running -and $differs) {
      Write-Host 'stopping pico'
      $stopped = $true
      & (Join-Path $bin 'pico.exe') --home $home_ stop
      if ($LASTEXITCODE -ne 0) { Fail 'could not stop pico' }
      for ($try = 0; (Running-Version) -and $try -lt 60; $try++) { Start-Sleep -Milliseconds 500 }
      if (Running-Version) { Fail 'pico is still running after stop' }
    }

    New-Item -ItemType Directory -Path $bin, (Join-Path $tmp 'old') -Force -ErrorAction Stop | Out-Null
    foreach ($name in $names) {
      $installed = Join-Path $bin $name
      if (Test-Path -LiteralPath $installed) {
        if (Same-File $installed ([IO.Path]::Combine($tmp, 'bin', $name))) { continue }
        Copy-Item -LiteralPath $installed -Destination (Join-Path $tmp "copy-$name") -ErrorAction Stop
        Move-Item -LiteralPath (Join-Path $tmp "copy-$name") -Destination ([IO.Path]::Combine($tmp, 'old', $name)) -ErrorAction Stop
      }
      try { Move-Retry ([IO.Path]::Combine($tmp, 'bin', $name)) $installed } catch { Fail "could not install $installed" }
    }
    & (Join-Path $bin 'pico-launcher.exe') stage --home $home_ ([IO.Path]::Combine($tmp, 'release'))
    if ($LASTEXITCODE -ne 0) { Fail "could not stage $version" }
    & (Join-Path $bin 'pico.exe') --home $home_ start
    if ($LASTEXITCODE -ne 0) { Fail 'pico did not start' }
    $running = Running-Version
    if ($running -ne $version) { Fail "pico runs $(if ($running) { $running } else { 'no version' }), not $version" }

    $finished = $true
    Write-Host "pico $version is running in $home_"
    Write-Host ''
    Write-Host 'Add pico to your PATH. For this window:'
    Write-Host ('  $env:Path = ' + (Quote "$bin;") + ' + $env:Path')
    if ($custom) { Write-Host ('  $env:PICO_HOME = ' + (Quote $home_)) }
    Write-Host 'For every new window:'
    Write-Host ('  [Environment]::SetEnvironmentVariable(''Path'', ' + (Quote "$bin;") + ' + [Environment]::GetEnvironmentVariable(''Path'', ''User''), ''User'')')
    if ($custom) { Write-Host ('  [Environment]::SetEnvironmentVariable(''PICO_HOME'', ' + (Quote $home_) + ', ''User'')') }
  } finally {
    if (-not $finished -and $tmp) {
      foreach ($name in 'pico.exe', 'pico-launcher.exe') {
        $old = [IO.Path]::Combine($tmp, 'old', $name)
        if (Test-Path -LiteralPath $old) {
          try { Move-Retry $old ([IO.Path]::Combine($home_, 'bin', $name)) } catch { Write-Host "error: could not put back $name" }
        }
      }
      if ($stopped) {
        Write-Host 'starting pico again'
        & ([IO.Path]::Combine($home_, 'bin', 'pico.exe')) --home $home_ start
        if ($LASTEXITCODE -ne 0) { Write-Host "error: could not start it; run: pico --home $(Quote $home_) start" }
      }
    }
    if ($tmp -and (Test-Path -LiteralPath $tmp)) { [IO.Directory]::Delete($tmp, $true) }
    [Net.ServicePointManager]::SecurityProtocol = $savedTls
    $global:LASTEXITCODE = $savedExit
  }
}
