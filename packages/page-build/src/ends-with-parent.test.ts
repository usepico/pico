import { describe, expect, it } from "vitest";
import { endsWithParent } from "./ends-with-parent.ts";

const options = { cwd: "/work", env: {} };

describe("endsWithParent", () => {
  it("runs the command itself on Windows, which has no /bin/sh", () => {
    const command = endsWithParent(["C:\\pico\\runtime.exe", "build.ts", "{}"], options, "win32");
    expect(command).toMatchObject({
      command: "C:\\pico\\runtime.exe",
      args: ["build.ts", "{}"],
      options: { cwd: "/work", killSignal: "SIGKILL" },
    });
  });
});
