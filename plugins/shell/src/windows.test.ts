import { describe, expect, it } from "@effect/vitest";
import {
  commandScript,
  encodedCommand,
  windowsLaunch,
  windowsShell,
} from "@pico/plugin-shell/windows";

const decoded = (base64: string) => {
  const bytes = Uint8Array.fromBase64(base64);
  let text = "";
  for (let at = 0; at < bytes.length; at += 2)
    text += String.fromCharCode((bytes[at] ?? 0) | ((bytes[at + 1] ?? 0) << 8));
  return text;
};

describe("the Windows shell", () => {
  it("is pwsh when PATH has it, else Windows PowerShell", () => {
    const found = (names: Record<string, string>) => (name: string) => names[name] ?? null;
    expect(windowsShell(found({ pwsh: "C:\\Program Files\\PowerShell\\7\\pwsh.exe" }))).toBe(
      "C:\\Program Files\\PowerShell\\7\\pwsh.exe",
    );
    expect(windowsShell(found({}))).toBe("powershell.exe");
  });

  it("takes the script as -EncodedCommand, base64 of its UTF-16LE text, as PowerShell's help shows for dir", () => {
    expect(encodedCommand("dir")).toBe("ZABpAHIA");
    expect(decoded(encodedCommand("Write-Output 'héllo ✓'"))).toBe("Write-Output 'héllo ✓'");
  });

  it("starts the shell with -NoProfile -NonInteractive and a wrapper that runs the command with every stream in the out file in UTF-8", () => {
    const [shell, ...args] = windowsLaunch("pwsh", "C:\\data\\it's", 5, 'echo "a b"');
    expect(shell).toBe("pwsh");
    expect(args.slice(0, 3)).toStrictEqual(["-NoProfile", "-NonInteractive", "-EncodedCommand"]);
    const wrapper = decoded(args[3] ?? "");
    expect(wrapper).toContain("$d = 'C:\\data\\it''s'");
    expect(wrapper).toContain("$p.WaitForExit(5000)");
    const inner = commandScript("C:\\data\\it's\\out", 'echo "a b"');
    expect(wrapper).toContain(`'${encodedCommand(inner)}'`);
    expect(inner).toContain("[Console]::OutputEncoding = [Text.Encoding]::UTF8");
    expect(inner).toContain(`& { echo "a b"\n} *> 'C:\\data\\it''s\\out'`);
  });

  it("records its pid first, and kills the command's process tree whether the command exits or times out, before it writes the exit file", () => {
    const [, ...args] = windowsLaunch("pwsh", "C:\\data\\c1", 5, "notepad");
    const lines = decoded(args[3] ?? "").split("\n");
    const at = (start: string) => lines.findIndex((line) => line.startsWith(start));
    expect(lines.slice(1, 3)).toStrictEqual([
      'Set-Content -LiteralPath "$d\\pid.tmp" -Value $PID -Encoding ascii',
      'Move-Item -LiteralPath "$d\\pid.tmp" -Destination "$d\\pid" -Force',
    ]);
    expect(lines[at("if ($p.WaitForExit")]).toBe(
      "if ($p.WaitForExit(5000)) { $line = \"exited $($p.ExitCode)\" } else { $line = 'timeout 5' }",
    );
    expect(at("Stop-Tree $p.Id")).toBe(at("if ($p.WaitForExit") + 1);
    expect(at('Set-Content -LiteralPath "$d\\exit.$PID.tmp"')).toBe(at("Stop-Tree $p.Id") + 1);
    expect(lines[at("function Stop-Tree")]).toContain(
      'Get-CimInstance Win32_Process -Filter "ParentProcessId=$id" | ForEach-Object { Stop-Tree $_.ProcessId }',
    );
  });

  it("writes the exit file only when no exit file is there yet, from a temporary file of its own", () => {
    const [, ...args] = windowsLaunch("pwsh", "C:\\data\\c1", 5, "notepad");
    const lines = decoded(args[3] ?? "").split("\n");
    expect(lines.slice(-2)).toStrictEqual([
      'Set-Content -LiteralPath "$d\\exit.$PID.tmp" -Value $line -Encoding ascii',
      'try { [IO.File]::Move("$d\\exit.$PID.tmp", "$d\\exit") } catch { Remove-Item -LiteralPath "$d\\exit.$PID.tmp" -Force }',
    ]);
  });
});
