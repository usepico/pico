import { expect, it } from "@effect/vitest";
import * as Schema from "effect/Schema";
import { externalAddress, FrameReport } from "./frame.ts";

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

it("gives the address of a link the user's browser may open, and null for any other", () => {
  expect(
    [
      "https://example.com/a?b=1#c",
      "http://example.com/plain",
      "mailto:harbor@example.com",
      "   https://example.com/spaced",
      "file:///etc/hosts",
      "javascript:alert(1)",
      "acme:x",
      "./other.html",
      "//example.com/x",
      "",
    ].map(externalAddress),
  ).toStrictEqual([
    "https://example.com/a?b=1#c",
    "http://example.com/plain",
    "mailto:harbor@example.com",
    "https://example.com/spaced",
    null,
    null,
    null,
    null,
    null,
    null,
  ]);
});
