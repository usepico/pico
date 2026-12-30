# usage: no-vcruntime.ps1 <exe>...
$ErrorActionPreference = 'Stop'
$vswhere = Join-Path ${env:ProgramFiles(x86)} 'Microsoft Visual Studio\Installer\vswhere.exe'
$dumpbin = & $vswhere -latest -products * -find 'VC\Tools\MSVC\**\bin\Hostx64\x64\dumpbin.exe' | Select-Object -First 1
if (-not $dumpbin) { throw 'could not find dumpbin' }
foreach ($exe in $args) {
  $dependents = (& $dumpbin /dependents $exe) -join "`n"
  if ($LASTEXITCODE -ne 0) { throw "dumpbin could not read $exe" }
  Write-Host $dependents
  if ($dependents -match '(?i)VCRUNTIME') { throw "$exe imports the Visual C++ runtime" }
}
$global:LASTEXITCODE = 0
