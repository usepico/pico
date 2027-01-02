import { describe, expect, it } from "@effect/vitest";
import { nameMax } from "@usepico/ui-desktop/name-width";

describe("the widest name of a host", () => {
  it.each([
    [1400, 230],
    [1100, 230],
    [820, 230],
    [650, 160],
    [480, 90],
    [320, 90],
  ])("is in a window %i px wide %i px", (width, widest) => {
    expect(nameMax(width)).toBe(widest);
  });
});
