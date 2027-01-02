import { expect, it } from "@effect/vitest";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { FrameReport } from "./frame.ts";

const decode = Schema.decodeUnknownOption(FrameReport);

it("decodes a scroll report with its reader flag", () => {
  expect(decode({ kind: "scroll", top: 900, reader: true })).toStrictEqual(
    Option.some({ kind: "scroll", top: 900, reader: true }),
  );
});

it("takes a report of the frame only with a finite number, and no other kind of message", () => {
  const taken = (value: unknown) => decode(value)._tag === "Some";
  expect([
    taken({ kind: "height", height: 480 }),
    taken({ kind: "height", height: Infinity }),
    taken({ kind: "height", height: Number.NaN }),
    taken({ kind: "height", height: "480" }),
    taken({ kind: "scroll", top: 12.5, reader: true }),
    taken({ kind: "scroll", top: Infinity, reader: false }),
    taken({ kind: "ready" }),
    taken({ kind: "pong", top: 900 }),
    taken({ kind: "pong" }),
    taken({ kind: "open", url: "https://example.com/a?b=1#c" }),
    taken({ kind: "open", url: "http://example.com/plain" }),
    taken({ kind: "open", url: "mailto:harbor@example.com" }),
    taken({ kind: "open", url: "   https://example.com/spaced" }),
    taken({ kind: "open", url: "file:///etc/hosts" }),
    taken({ kind: "open", url: "javascript:alert(1)" }),
    taken({ kind: "open", url: "acme:x" }),
    taken({ kind: "open", url: "./other.html" }),
    taken({ kind: "open", url: "//example.com/x" }),
    taken({ kind: "open", url: "" }),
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
    false,
    true,
    true,
    true,
    true,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
    true,
    false,
    false,
    false,
  ]);
});
