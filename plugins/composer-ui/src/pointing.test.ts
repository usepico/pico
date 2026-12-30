import { describe, expect, it } from "@effect/vitest";
import { isPlainClick } from "@usepico/composer-ui/testing";

const click = { button: 0, shiftKey: false, ctrlKey: false, metaKey: false, altKey: false };

describe("a click on a chip", () => {
  it("is plain when it is the primary button without a modifier", () => {
    expect(isPlainClick(click)).toBe(true);
  });

  it("is not plain with another button or with Shift, Ctrl, Cmd or Alt held", () => {
    for (const change of [
      { button: 2 },
      { button: 1 },
      { shiftKey: true },
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
    ])
      expect(isPlainClick({ ...click, ...change }), JSON.stringify(change)).toBe(false);
  });
});
