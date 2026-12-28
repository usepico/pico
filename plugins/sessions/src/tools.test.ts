import { describe, expect, it } from "@effect/vitest";
import { sessions } from "@usepico/sessions";

describe("pico/sessions", () => {
  it("requires only pico/loop, pico/jobs, pico/models and pico/transcript", () => {
    expect(sessions.requires.map(({ name }) => name).toSorted()).toStrictEqual([
      "pico/jobs",
      "pico/loop",
      "pico/models",
      "pico/transcript",
    ]);
  });
});
