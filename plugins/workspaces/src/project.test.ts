import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { absoluteProject, isWindowsPath } from "@usepico/workspaces/project";

const absolute = (platform: string | undefined, path: string) =>
  Schema.is(absoluteProject(platform))(path);

describe("absoluteProject", () => {
  it("takes on macOS and Linux only a path starting with /, and on Windows only a drive path or a UNC path", () => {
    expect(absolute("darwin", "/a")).toBe(true);
    expect(absolute("linux", "/Users/me/app")).toBe(true);
    expect(absolute("darwin", "C:\\app")).toBe(false);
    expect(absolute("linux", "\\\\server\\share")).toBe(false);
    expect(absolute("darwin", "rel/path")).toBe(false);
    expect(absolute("win32", "C:\\app")).toBe(true);
    expect(absolute("win32", "d:/app")).toBe(true);
    expect(absolute("win32", "\\\\server\\share")).toBe(true);
    expect(absolute("win32", "//server/share/app")).toBe(true);
    expect(absolute("win32", "/a")).toBe(false);
    expect(absolute("win32", "C:app")).toBe(false);
    expect(absolute("win32", "rel\\path")).toBe(false);
  });

  it("takes in a page, which has no platform, a path starting with / or a drive path or a UNC path, and nothing relative", () => {
    expect(absolute(undefined, "/a/b")).toBe(true);
    expect(absolute(undefined, "C:\\Users\\me\\demo")).toBe(true);
    expect(absolute(undefined, "d:/demo")).toBe(true);
    expect(absolute(undefined, "\\\\server\\share")).toBe(true);
    expect(absolute(undefined, "demo")).toBe(false);
    expect(absolute(undefined, "./demo")).toBe(false);
    expect(absolute(undefined, "C:demo")).toBe(false);
  });

  it("names the platform's rule in what it expects", () => {
    const refusal = (platform: string | undefined) =>
      String(Schema.decodeUnknownExit(absoluteProject(platform))("demo"));
    expect(refusal("win32")).toContain("C:\\Users\\me\\app");
    expect(refusal("darwin")).toContain("/Users/me/app");
    expect(refusal("darwin")).not.toContain("C:");
    expect(refusal(undefined)).toContain("/Users/me/app or C:");
  });
});

describe("isWindowsPath", () => {
  it("is true for a drive path and a UNC path, and false for a POSIX path, even one with a backslash", () => {
    expect(isWindowsPath("C:\\Users\\me")).toBe(true);
    expect(isWindowsPath("c:/Users/me")).toBe(true);
    expect(isWindowsPath("\\\\server\\share")).toBe(true);
    expect(isWindowsPath("/a/b\\c")).toBe(false);
    expect(isWindowsPath("demo")).toBe(false);
  });
});
