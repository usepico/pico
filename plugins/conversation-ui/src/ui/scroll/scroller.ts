import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { Seq } from "@usepico/transcript/api";
import { arrive } from "./arrive.ts";
import { keepInPlace } from "../motion.ts";

// What the conversation does on its scroller: keeps a step button where it is when its detail opens, and
// brings a row into view when a place names it. newest is the seq of the newest entry the device holds.
export const Scroller = Mount.make(
  "pico/conversation-ui/Scroller",
  { args: { newest: Schema.NullOr(Seq) } },
  (scroller: HTMLElement, first, changes) =>
    Effect.all([keepInPlace(scroller), arrive(scroller, first, changes)], {
      concurrency: "unbounded",
      discard: true,
    }).pipe(Effect.scoped, Effect.as(Component.noop)),
);
