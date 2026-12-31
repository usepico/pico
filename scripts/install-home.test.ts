import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, expect, it } from "vitest";
import { hints } from "./install-home.ts";

describe("install:home", () => {
  it("stops before it writes when the home is inside the checkout and git does not ignore it", () => {
    const repo = dirname(import.meta.dirname);
    const home = join(repo, "home-of-a-test");
    const script = join(import.meta.dirname, "install-home.ts");
    // Without cargo, a run that goes on fails before it builds.
    const git = dirname(Bun.which("git") ?? "");
    const run = Bun.spawnSync([process.execPath, script, "--home", home], { env: { PATH: git } });
    expect({ code: run.exitCode, stderr: run.stderr.toString(), made: existsSync(home) }).toEqual({
      code: 1,
      stderr: expect.stringContaining(`install-home: ${home} is inside the checkout ${repo}`),
      made: false,
    });
  });
});

describe("install:home hints", () => {
  it("quote a home with an apostrophe the PowerShell way on Windows, doubling the quote, and a $ keeps the PATH line in single quotes", () => {
    expect(hints("C:\\Users\\O'Brien\\pico", "C:\\Users\\O'Brien\\pico\\bin", "win32")).toEqual([
      "Add C:\\Users\\O'Brien\\pico\\bin to PATH, for example in your PowerShell profile:",
      '  $env:Path = "C:\\Users\\O\'Brien\\pico\\bin;$env:Path"',
      "",
      "Then start pico with: usepico --home 'C:\\Users\\O''Brien\\pico' start",
    ]);
    expect(hints("C:\\a $x 'b", "C:\\a $x 'b\\bin", "win32")).toEqual([
      "Add C:\\a $x 'b\\bin to PATH, for example in your PowerShell profile:",
      "  $env:Path = 'C:\\a $x ''b\\bin;' + $env:Path",
      "",
      "Then start pico with: usepico --home 'C:\\a $x ''b' start",
    ]);
    expect(hints("C:\\pico", "C:\\pico\\bin", "win32").at(-1)).toBe(
      "Then start pico with: usepico --home C:\\pico start",
    );
  });

  it("quote a home with an apostrophe the POSIX way elsewhere", () => {
    expect(hints("/home/o'brien/pico", "/home/o'brien/pico/bin", "linux")).toEqual([
      "Add /home/o'brien/pico/bin to PATH, for example in ~/.zshrc or ~/.bashrc:",
      '  export PATH="/home/o\'brien/pico/bin:$PATH"',
      "",
      "Then start pico with: usepico --home '/home/o'\\''brien/pico' start",
    ]);
  });
});
