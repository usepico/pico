import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { FrameReport } from "./frame.ts";

const decode = Schema.decodeUnknownOption(FrameReport);

it("takes a report of the frame only with a finite number, and no other kind of message", () => {
  const taken = (value: unknown) => decode(value)._tag === "Some";
  expect([
    taken({ kind: "height", height: 480 }),
    taken({ kind: "height", height: Infinity }),
    taken({ kind: "height", height: Number.NaN }),
    taken({ kind: "height", height: "480" }),
    taken({ kind: "scroll", top: 12.5 }),
    taken({ kind: "scroll", top: Infinity }),
    taken({ kind: "ready" }),
    taken({ kind: "pong" }),
    taken({ kind: "open", url: "https://example.com/" }),
    taken({ kind: "open", url: 3 }),
    taken({ kind: "ready", extra: 1 }),
    taken({ kind: "navigate", to: "http://example.invalid" }),
    taken("ready"),
    taken(null),
  ]).toStrictEqual([
    true,
    false,
    false,
    false,
    true,
    false,
    true,
    true,
    true,
    false,
    true,
    false,
    false,
    false,
  ]);
});
