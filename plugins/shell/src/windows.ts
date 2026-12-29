// Windows support is unverified: no test runs these scripts on Windows.

export const windowsShell = (onPath: (name: string) => string | null) =>
  onPath("pwsh") ?? "powershell.exe";

// -EncodedCommand takes the script as base64 of its UTF-16LE text, which survives Windows argument
// quoting whatever quotes the command holds.
export const encodedCommand = (script: string) => {
  const bytes = new Uint8Array(script.length * 2);
  for (let at = 0; at < script.length; at++) {
    const unit = script.charCodeAt(at);
    bytes[at * 2] = unit & 0xff;
    bytes[at * 2 + 1] = unit >> 8;
  }
  return bytes.toBase64();
};

const quoted = (text: string) => `'${text.replaceAll("'", "''")}'`;

export const shellArgs = (script: string) => [
  "-NoProfile",
  "-NonInteractive",
  "-EncodedCommand",
  encodedCommand(script),
];

export const commandScript = (out: string, command: string) =>
  [
    "$PSDefaultParameterValues['Out-File:Encoding'] = 'utf8'",
    "[Console]::OutputEncoding = [Text.Encoding]::UTF8",
    "$OutputEncoding = [Text.Encoding]::UTF8",
    `& { ${command}\n} *> ${quoted(out)}`,
    "$ok = $?",
    "if ($LASTEXITCODE) { exit $LASTEXITCODE } elseif ($ok) { exit 0 } else { exit 1 }",
  ].join("\n");

// A PowerShell started with DETACHED_PROCESS, which is what Bun's detached means on Windows, exits without running its script.
export const detachedOn = (platform: NodeJS.Platform) => platform !== "win32";

// taskkill /T cannot reach the children of a process that has exited, so Stop-Tree finds them by
// parent pid. File.Move fails when the destination exists.
export const wrapperScript = (shell: string, dir: string, timeout: number, command: string) =>
  [
    `$d = ${quoted(dir)}`,
    'Set-Content -LiteralPath "$d\\pid.tmp" -Value $PID -Encoding ascii',
    'Move-Item -LiteralPath "$d\\pid.tmp" -Destination "$d\\pid" -Force',
    'function Stop-Tree($id) { Get-CimInstance Win32_Process -Filter "ParentProcessId=$id" | ForEach-Object { Stop-Tree $_.ProcessId }; Stop-Process -Id $id -Force -ErrorAction SilentlyContinue }',
    `$p = Start-Process -FilePath ${quoted(shell)} -ArgumentList ${shellArgs(
      commandScript(`${dir}\\out`, command),
    )
      .map(quoted)
      .join(",")} -NoNewWindow -PassThru`,
    "$null = $p.Handle",
    `if ($p.WaitForExit(${timeout * 1000})) { $line = "exited $($p.ExitCode)" } else { $line = 'timeout ${timeout}' }`,
    "Stop-Tree $p.Id",
    'Set-Content -LiteralPath "$d\\exit.$PID.tmp" -Value $line -Encoding ascii',
    'try { [IO.File]::Move("$d\\exit.$PID.tmp", "$d\\exit") } catch { Remove-Item -LiteralPath "$d\\exit.$PID.tmp" -Force }',
  ].join("\n");

export const windowsLaunch = (shell: string, dir: string, timeout: number, command: string) => [
  shell,
  ...shellArgs(wrapperScript(shell, dir, timeout, command)),
];

export const treeKill = (pid: number) => ["taskkill", "/T", "/F", "/PID", String(pid)];
