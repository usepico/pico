import { describe, it } from "@effect/vitest";
import { ownProcess } from "../test/own-process.ts";
import { lineGoesOn, slotOutlastsSleep } from "../test/slot-line.ts";

describe("a slot after pico was killed", () => {
  it.live(
    "stays held: the work in it runs again to its end, and then the line in its order",
    () => lineGoesOn("SIGKILL"),
    ownProcess,
  );

  it.live(
    "stays held around steps, a sleep and a child, and is not taken again once given back",
    () => slotOutlastsSleep("SIGKILL"),
    ownProcess,
  );
});
