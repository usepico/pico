import { describe, expect, it } from "vitest";
import { hints } from "./install-home.ts";

describe("install:home hints", () => {
  it("quote a home with an apostrophe the PowerShell way on Windows, doubling the quote, and a $ keeps the PATH line in single quotes", () => {
    expect(hints("C:\\Users\\O'Brien\\pico", "C:\\Users\\O'Brien\\pico\\bin", "win32")).toEqual([
      "Add C:\\Users\\O'Brien\\pico\\bin to PATH, for example in your PowerShell profile:",
      '  $env:Path = "C:\\Users\\O\'Brien\\pico\\bin;$env:Path"',
      "",
      "Then start pico with: pico --home 'C:\\Users\\O''Brien\\pico' start",
    ]);
    expect(hints("C:\\a $x 'b", "C:\\a $x 'b\\bin", "win32")).toEqual([
      "Add C:\\a $x 'b\\bin to PATH, for example in your PowerShell profile:",
      "  $env:Path = 'C:\\a $x ''b\\bin;' + $env:Path",
      "",
      "Then start pico with: pico --home 'C:\\a $x ''b' start",
    ]);
    expect(hints("C:\\pico", "C:\\pico\\bin", "win32").at(-1)).toBe(
      "Then start pico with: pico --home C:\\pico start",
    );
  });

  it("quote a home with an apostrophe the POSIX way elsewhere", () => {
    expect(hints("/home/o'brien/pico", "/home/o'brien/pico/bin", "linux")).toEqual([
      "Add /home/o'brien/pico/bin to PATH, for example in ~/.zshrc or ~/.bashrc:",
      '  export PATH="/home/o\'brien/pico/bin:$PATH"',
      "",
      "Then start pico with: pico --home '/home/o'\\''brien/pico' start",
    ]);
  });
});
