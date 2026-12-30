& {
  $version = '@version@'
  $sha256 = '@sha256@'
  $repo = '@repo@'
  $asset = "pico-$version-windows-x64.tar.gz"
  $ErrorActionPreference = 'Continue'
  $hadExit = [bool](Get-Variable -Name LASTEXITCODE -Scope Global -ErrorAction SilentlyContinue)
  $savedExit = if ($hadExit) { $global:LASTEXITCODE }
  $savedTls = [Net.ServicePointManager]::SecurityProtocol
  $tmp = $null
  $home_ = $null
  $stopped = $false
  $unpacked = $false
  $finished = $false

  function Fail($message) { throw "pico install: $message" }

  function Quote($text) { "'" + $text.Replace("'", "''") + "'" }

  function Launcher-Status {
    $launcher = [IO.Path]::Combine($home_, 'bin', 'pico-launcher.exe')
    if (-not (Test-Path -LiteralPath $launcher)) { return '' }
    (& $launcher status --home $home_ 2>&1 | ForEach-Object { "$_" }) -join "`n"
  }

  function Running-Version {
    if ((Launcher-Status) -match '"running":"([^"]*)"') { return $Matches[1] }
    return ''
  }

  function Launcher-Exe { [IO.Path]::Combine($home_, 'bin', 'pico-launcher.exe') }

  # While a launcher is alive, pico-launcher.exe cannot be replaced, even when it has no running version yet.
  function Launcher-Pid($exe = (Launcher-Exe)) {
    if (-not (Test-Path -LiteralPath $exe)) { return $null }
    try { return ((& $exe status --home $home_ 2>$null | Out-String) | ConvertFrom-Json).launcher.pid } catch { return $null }
  }

  function Launcher-Alive { $null -ne (Launcher-Pid) }

  # Recovery asks the launcher it is putting back and kills it by pid, because the release that just failed may hang on every command, `pico stop` included.
  function Stop-Launcher($exe) {
    $id = Launcher-Pid $exe
    if ($null -eq $id) { return }
    Write-Host 'stopping pico'
    Stop-Process -Id $id -Force -ErrorAction SilentlyContinue
    for ($try = 0; $null -ne (Launcher-Pid $exe) -and $try -lt 60; $try++) { Start-Sleep -Milliseconds 500 }
  }

  function Stop-Pico {
    Write-Host 'stopping pico'
    & (Join-Path ([IO.Path]::Combine($home_, 'bin')) 'pico.exe') --home $home_ stop | Out-Host
    $ok = $LASTEXITCODE -eq 0
    for ($try = 0; (Launcher-Alive) -and $try -lt 60; $try++) { Start-Sleep -Milliseconds 500 }
    $ok -and -not (Launcher-Alive)
  }

  # Compares paths as text, because a home may hold spaces and characters a pattern would read.
  function App-Open {
    $prefix = (Join-Path $home_ 'app') + [IO.Path]::DirectorySeparatorChar
    @(Get-CimInstance Win32_Process -ErrorAction Stop | Where-Object { $_.ExecutablePath -and $_.ExecutablePath.StartsWith($prefix, [StringComparison]::OrdinalIgnoreCase) }).Count -gt 0
  }

  # The version this home runs, or starts next: what pico-launcher runs, else what it staged, else the current one.
  function Target-Version {
    $exe = Launcher-Exe
    if (-not (Test-Path -LiteralPath $exe)) { return '' }
    try { $status = (& $exe status --home $home_ 2>$null | Out-String) | ConvertFrom-Json } catch { return '' }
    if ($status.running) { return $status.running }
    if ($status.staged -and $status.staged.version) { return $status.staged.version }
    if ($status.current) { return $status.current }
    return ''
  }

  function Remove-Tree($path) {
    for ($try = 1; ; $try++) {
      try {
        [IO.Directory]::Delete($path, $true)
        return
      } catch {
        if (-not (Test-Path -LiteralPath $path)) { return }
        if ($try -ge 10) {
          Write-Host "warning: could not delete $path; delete it yourself"
          return
        }
        Start-Sleep -Milliseconds 500
      }
    }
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

  # Move-Item moves the files of a directory one by one when it cannot rename the directory, and leaves it half moved.
  function Move-Dir($from, $to) {
    for ($try = 1; ; $try++) {
      try {
        [IO.Directory]::Move($from, $to)
        return
      } catch {
        if ($try -ge 20) { throw }
        Start-Sleep -Milliseconds 500
      }
    }
  }

  # The new app is in place exactly when the directory it was unpacked to is gone, and each move is one rename, so an interruption at any line leaves the home to read this from.
  function Restore-App {
    $moved = -not (Test-Path -LiteralPath ([IO.Path]::Combine($tmp, 'app')))
    $target = Target-Version
    $app = Join-Path $home_ 'app'
    $oldApp = [IO.Path]::Combine($tmp, 'old', 'app')
    if ($moved -and $target -eq $version) {
      if (Test-Path -LiteralPath $oldApp) { Remove-Tree $oldApp }
      Write-Host "pico runs $version, or starts it next, so its app stays. Run this command again to finish installing"
      return
    }
    if ($moved) { Remove-Tree $app }
    if (Test-Path -LiteralPath $oldApp) {
      try { Move-Dir $oldApp $app } catch { Write-Host "error: could not put back the app; the old one is $oldApp" }
    }
    Write-Host "pico runs $(if ($target) { $target } else { 'no version' }); the app is the one of that version"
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
    $unpacked = $true

    try { $open = App-Open } catch { Fail "could not check whether pico's window is open: $_" }
    if ($open) { Fail "pico's window is open. Close it, then run this command again" }

    $bin = Join-Path $home_ 'bin'
    $names = 'pico.exe', 'pico-launcher.exe'
    $alive = Launcher-Alive
    $differs = (Running-Version) -ne $version
    foreach ($name in $names) {
      $installed = Join-Path $bin $name
      if (-not (Test-Path -LiteralPath $installed) -or -not (Same-File $installed ([IO.Path]::Combine($tmp, 'bin', $name)))) { $differs = $true }
    }
    if ($alive -and $differs) {
      $stopped = $true
      if (-not (Stop-Pico)) { Fail 'could not stop pico' }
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
    $app = Join-Path $home_ 'app'
    if (Test-Path -LiteralPath $app) {
      try { Move-Dir $app ([IO.Path]::Combine($tmp, 'old', 'app')) } catch { Fail "could not move $app aside; is pico's window open?" }
    }
    try { Move-Dir ([IO.Path]::Combine($tmp, 'app')) $app } catch { Fail "could not install $app" }
    & (Join-Path $bin 'pico-launcher.exe') stage --home $home_ ([IO.Path]::Combine($tmp, 'release'))
    if ($LASTEXITCODE -ne 0) { Fail "could not stage $version" }
    & (Join-Path $bin 'pico.exe') --home $home_ start
    if ($LASTEXITCODE -ne 0) { Fail 'pico did not start' }
    $running = Running-Version
    if ($running -ne $version) { Fail "pico runs $(if ($running) { $running } else { 'no version' }), not $version" }

    $finished = $true
    Write-Host "pico $version is running in $home_"
    Write-Host ''
    Write-Host 'Open pico''s window:'
    Write-Host ('  & ' + (Quote ([IO.Path]::Combine($home_, 'app', 'pico.exe'))) + ' --home ' + (Quote $home_))
    Write-Host ''
    Write-Host 'Add pico to your PATH. For this window:'
    Write-Host ('  $env:Path = ' + (Quote "$bin;") + ' + $env:Path')
    if ($custom) { Write-Host ('  $env:PICO_HOME = ' + (Quote $home_)) }
    Write-Host 'For every new window:'
    Write-Host ('  [Environment]::SetEnvironmentVariable(''Path'', ' + (Quote "$bin;") + ' + [Environment]::GetEnvironmentVariable(''Path'', ''User''), ''User'')')
    if ($custom) { Write-Host ('  [Environment]::SetEnvironmentVariable(''PICO_HOME'', ' + (Quote $home_) + ', ''User'')') }
  } finally {
    if (-not $finished -and $tmp) {
      try {
        $replaced = @('pico.exe', 'pico-launcher.exe' | Where-Object { Test-Path -LiteralPath ([IO.Path]::Combine($tmp, 'old', $_)) })
        if ($stopped -or $replaced.Count -gt 0) {
          $oldLauncher = [IO.Path]::Combine($tmp, 'old', 'pico-launcher.exe')
          Stop-Launcher $(if (Test-Path -LiteralPath $oldLauncher) { $oldLauncher } else { Launcher-Exe })
        }
        foreach ($name in $replaced) {
          $old = [IO.Path]::Combine($tmp, 'old', $name)
          try { Move-Retry $old ([IO.Path]::Combine($home_, 'bin', $name)) } catch { Write-Host "error: could not put back $name; the old one is $old" }
        }
        if ($stopped) {
          Write-Host 'starting pico again'
          & ([IO.Path]::Combine($home_, 'bin', 'pico.exe')) --home $home_ start
          if ($LASTEXITCODE -ne 0) { Write-Host "error: could not start it; run: pico --home $(Quote $home_) start" }
        }
        if ($unpacked) { Restore-App }
      } catch { Write-Host "error: $_" }
      if (@(Get-ChildItem -Force -LiteralPath ([IO.Path]::Combine($tmp, 'old')) -ErrorAction SilentlyContinue).Count -gt 0) {
        Write-Host "warning: the old binaries are still in $([IO.Path]::Combine($tmp, 'old')); keeping $tmp"
        $tmp = $null
      }
    }
    if ($tmp -and (Test-Path -LiteralPath $tmp)) { Remove-Tree $tmp }
    [Net.ServicePointManager]::SecurityProtocol = $savedTls
    if ($hadExit) { $global:LASTEXITCODE = $savedExit } else { Remove-Variable -Name LASTEXITCODE -Scope Global -ErrorAction SilentlyContinue }
  }
}
