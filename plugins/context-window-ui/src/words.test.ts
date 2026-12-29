import { describe, expect, it } from "@effect/vitest";
import { tokens, wordsOf } from "@usepico/context-window-ui/words";

const window = 200_000;
const line = 150_000;

describe("tokens", () => {
  it("writes thousands as k and millions as M, rounding the way a person would", () => {
    expect(
      [
        0, 999, 1_000, 1_500, 9_949, 10_000, 64_000, 64_500, 200_000, 999_499, 999_500, 1_000_000,
        1_250_000,
      ].map(tokens),
    ).toStrictEqual([
      "0",
      "999",
      "1k",
      "1.5k",
      "9.9k",
      "10k",
      "64k",
      "65k",
      "200k",
      "999k",
      "1M",
      "1M",
      "1.3M",
    ]);
  });
});

describe("what the meter says", () => {
  it("gives the share of the window as a percentage that rounds, with the tokens in the tooltip", () => {
    expect(wordsOf({ used: 64_000, contextWindow: window, compactsAbove: line })).toStrictEqual({
      label: "32%",
      name: "Context window usage: 32%",
      tip: ["64k / 200k tokens · as of last reply"],
      ring: 32,
      warning: false,
    });
    expect(wordsOf({ used: 63_999, contextWindow: window, compactsAbove: line }).label).toBe("32%");
  });

  it("warns above the line pico compacts at and not at it, and says so in words", () => {
    const at = wordsOf({ used: 150_000, contextWindow: window, compactsAbove: line });
    expect([at.warning, at.tip.length]).toStrictEqual([false, 1]);
    expect(wordsOf({ used: 156_000, contextWindow: window, compactsAbove: line })).toStrictEqual({
      label: "78%",
      name: "Context window usage: 78%",
      tip: ["156k / 200k tokens · as of last reply", "Compacts automatically above 75%"],
      ring: 78,
      warning: true,
    });
  });

  it("takes the share it names from the line pico gives, not from a number of its own", () => {
    expect(
      wordsOf({ used: 900_000, contextWindow: 1_000_000, compactsAbove: 800_000 }).tip,
    ).toStrictEqual(["900k / 1M tokens · as of last reply", "Compacts automatically above 80%"]);
  });

  it("never warns when pico does not compact the session", () => {
    expect(wordsOf({ used: 199_000, contextWindow: window, compactsAbove: null })).toMatchObject({
      warning: false,
      tip: ["199k / 200k tokens · as of last reply"],
    });
  });

  it("clamps the ring at the whole circle and not the number", () => {
    expect(wordsOf({ used: 250_000, contextWindow: window, compactsAbove: line })).toMatchObject({
      label: "125%",
      ring: 100,
    });
  });

  it("is a dash with an empty ring after a compaction, and no ring when the window is unknown", () => {
    expect(wordsOf({ used: null, contextWindow: window, compactsAbove: line })).toStrictEqual({
      label: "–",
      name: "Context window usage: not measured since the last compaction",
      tip: ["Compacted. Updates after the next reply."],
      ring: 0,
      warning: false,
    });
    expect(wordsOf({ used: null, contextWindow: null, compactsAbove: null }).ring).toBeNull();
  });

  it("is the tokens used, with no ring, percentage or warning, when the window is unknown", () => {
    expect(wordsOf({ used: 64_000, contextWindow: null, compactsAbove: null })).toStrictEqual({
      label: "64k",
      name: "Context window usage: 64k tokens used",
      tip: ["64k tokens used · as of last reply"],
      ring: null,
      warning: false,
    });
  });

  it("is 6% of a window of a million tokens for 64k used", () => {
    expect(
      wordsOf({ used: 64_000, contextWindow: 1_000_000, compactsAbove: 750_000 }),
    ).toMatchObject({
      label: "6%",
      tip: ["64k / 1M tokens · as of last reply"],
    });
  });
});
