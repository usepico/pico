import { describe, expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { absoluteProject } from "@usepico/workspaces/project";

const absolute = (platform: string, path: string) => Schema.is(absoluteProject(platform))(path);

describe("absoluteProject", () => {
  it("takes on macOS and Linux only a path starting with /", () => {
    expect(absolute("darwin", "/a")).toBe(true);
    expect(absolute("linux", "/Users/me/app")).toBe(true);
    expect(absolute("darwin", "C:\\app")).toBe(false);
    expect(absolute("linux", "\\\\server\\share")).toBe(false);
    expect(absolute("darwin", "rel/path")).toBe(false);
  });

  it("takes on Windows only a drive path or a UNC path", () => {
    expect(absolute("win32", "C:\\app")).toBe(true);
    expect(absolute("win32", "d:/app")).toBe(true);
    expect(absolute("win32", "\\\\server\\share")).toBe(true);
    expect(absolute("win32", "//server/share/app")).toBe(true);
    expect(absolute("win32", "/a")).toBe(false);
    expect(absolute("win32", "C:app")).toBe(false);
    expect(absolute("win32", "rel\\path")).toBe(false);
  });
});
