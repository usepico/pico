# usage: smoke-developer-mode.ps1 -Package <dir with install.ps1 and the archive> -Version <version>
# Runs install.ps1 as a user that is not an administrator, first with Developer Mode off and then on.
param(
  [Parameter(Mandatory)][string]$Package,
  [Parameter(Mandatory)][string]$Version
)
$ErrorActionPreference = 'Stop'

function Fail($message) { throw "smoke: $message" }

$key = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\AppModelUnlock'
$share = 'C:\pico-smoke-user'
$name = 'picosmoke'
$password = ConvertTo-SecureString ([Guid]::NewGuid().ToString('N') + 'aA1!') -AsPlainText -Force
$credential = New-Object Management.Automation.PSCredential("$env:COMPUTERNAME\$name", $password)
$previous = (Get-ItemProperty -Path $key -Name AllowDevelopmentWithoutDevLicense -ErrorAction SilentlyContinue).AllowDevelopmentWithoutDevLicense

function Set-DeveloperMode($on) {
  New-Item -Path $key -Force | Out-Null
  Set-ItemProperty -Path $key -Name AllowDevelopmentWithoutDevLicense -Type DWord -Value ([int]$on)
}

function As-User($script) {
  Remove-Item Env:PSModulePath -ErrorAction SilentlyContinue
  $file = Join-Path $share 'child.ps1'
  Set-Content -LiteralPath $file -Value $script -Encoding ascii
  Remove-Item -LiteralPath (Join-Path $share 'out') -Force -ErrorAction SilentlyContinue
  $process = Start-Process -FilePath (Join-Path ([Environment]::GetFolderPath('System')) 'WindowsPowerShell\v1.0\powershell.exe') `
    -ArgumentList '-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', $file `
    -Credential $credential -LoadUserProfile -WorkingDirectory $share -PassThru -WindowStyle Hidden
  if (-not $process.WaitForExit(600000)) { Fail 'the user session did not finish' }
  if (-not (Test-Path -LiteralPath (Join-Path $share 'out'))) { Fail 'the user session wrote nothing' }
  Get-Content -Raw -LiteralPath (Join-Path $share 'out')
}

try {
  New-LocalUser -Name $name -Password $password -AccountNeverExpires | Out-Null
  Add-LocalGroupMember -Group 'Users' -Member $name
  New-Item -ItemType Directory -Path $share | Out-Null
  Copy-Item -LiteralPath $Package -Destination (Join-Path $share 'package') -Recurse
  & icacls $share /grant "${name}:(OI)(CI)M" | Out-Null
  $isAdmin = (Get-LocalGroupMember -Group 'Administrators' | Where-Object { $_.Name -like "*\$name" })
  if ($isAdmin) { Fail "$name is an administrator" }

  $install = @"
`$ErrorActionPreference = 'Continue'
`$system = [Environment]::GetFolderPath('System')
`$env:Path = (@(`$system, `$env:SystemRoot, (Join-Path `$system 'WindowsPowerShell\v1.0')) -join ';')
`$tools = @('bun', 'cargo', 'node' | Where-Object { Get-Command `$_ -ErrorAction SilentlyContinue })
`$profileDir = [Environment]::GetFolderPath('UserProfile')
`$env:USERPROFILE = `$profileDir
`$env:TEMP = `$env:TMP = Join-Path `$profileDir 'AppData\Local\Temp'
New-Item -ItemType Directory -Force -Path `$env:TEMP | Out-Null
`$env:PICO_HOME = Join-Path `$profileDir 'pico home'
`$env:PICO_RELEASE_URL = ([Uri]'$share\package').AbsoluteUri
`$elevated = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
try { Get-Content -Raw -LiteralPath '$share\package\install.ps1' | iex; `$r = 'installed' } catch { `$r = 'refused: ' + `$_.Exception.Message }
`$lines = @("tools=`$(`$tools -join ',')", "user=`$([Environment]::UserName)", "elevated=`$elevated", `$r, "home=`$(Test-Path `$env:PICO_HOME)")
if (`$r -eq 'installed') {
  `$lines += (& (Join-Path `$env:PICO_HOME 'bin\usepico.exe') --home `$env:PICO_HOME status 2>&1 | ForEach-Object { "`$_" })
  & (Join-Path `$env:PICO_HOME 'bin\usepico.exe') --home `$env:PICO_HOME stop
}
Set-Content -LiteralPath '$share\out' -Value `$lines -Encoding ascii
"@

  Write-Host "== Developer Mode off (it was $previous): a user that is not an administrator is told to turn it on, and nothing is installed"
  Set-DeveloperMode $false
  $out = As-User $install
  Write-Host $out
  if ($out -notmatch 'elevated=False') { Fail 'the user is elevated' }
  if ($out -notmatch '(?m)^tools=\r?$') { Fail 'bun, cargo or node is on the user''s PATH' }
  if ($out -notmatch 'refused: .*Developer Mode') { Fail 'the installer did not name Developer Mode' }
  if ($out -notmatch 'home=False') { Fail 'the installer created the home before it checked' }

  Write-Host "== Developer Mode on: the same user installs $Version"
  Set-DeveloperMode $true
  $out = As-User $install
  Write-Host $out
  if ($out -notmatch 'elevated=False') { Fail 'the user is elevated' }
  if ($out -notmatch "(?m)^installed\r?$") { Fail 'the installer did not install with Developer Mode on' }
  if ($out -notmatch "running: $([regex]::Escape($Version))") { Fail "pico does not run $Version" }
} finally {
  if ($null -eq $previous) { Remove-ItemProperty -Path $key -Name AllowDevelopmentWithoutDevLicense -ErrorAction SilentlyContinue } else { Set-DeveloperMode ([bool]$previous) }
  Remove-LocalUser -Name $name -ErrorAction SilentlyContinue
}
$global:LASTEXITCODE = 0
