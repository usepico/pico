import { describe, expect, it } from "vitest";
import { Decision } from "@pico/kernel-api";

describe("Decision", () => {
  it("continues with the input the handler passes on", () => {
    expect(Decision.continue({ command: "ls" })).toEqual({
      _tag: "Continue",
      input: { command: "ls" },
    });
  });

  it("blocks with the handler's message", () => {
    expect(Decision.block("rm is not allowed here")).toEqual({
      _tag: "Block",
      message: "rm is not allowed here",
    });
  });
});
