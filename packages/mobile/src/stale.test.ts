import { expect, it } from "vitest";
import * as Duration from "effect/Duration";
import { needsNewLink } from "@usepico/mobile/app";

const down = (seconds: number, tokenRefused = false) => ({
  failure: { problem: "nothing listens", tokenRefused },
  downFor: Duration.seconds(seconds),
  lost: true,
});

it("says a new link may be needed once the endpoint has been out of reach for 15 s, or at once when its port refused the token", () => {
  expect([
    needsNewLink(undefined),
    needsNewLink(down(14.9)),
    needsNewLink(down(15)),
    needsNewLink(down(0, true)),
  ]).toStrictEqual([false, false, true, true]);
});
