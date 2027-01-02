import { describe, expect, it } from "@effect/vitest";
import { steady } from "@usepico/ui/client";

describe("steady", () => {
  it("gives back the value it gave for a key when the new one is the same data, and the new one otherwise", () => {
    const steadily = steady<{ readonly at: number }>();
    const first = { at: 1 };
    expect(steadily("a", first)).toBe(first);
    expect(steadily("a", { at: 1 })).toBe(first);
    const second = { at: 2 };
    expect(steadily("a", second)).toBe(second);
    expect(steadily("b", { at: 2 })).not.toBe(second);
  });
});
