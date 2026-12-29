import * as Effect from "effect/Effect";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { arrive } from "./arrive.ts";
import { keepInPlace } from "../motion.ts";

// What the conversation does on its scroller: keeps a step button where it is when its detail opens, and
// brings a row into view when a place names it.
export const Scroller = Mount.make("pico/conversation-ui/Scroller", {}, (scroller: HTMLElement) =>
  Effect.all([keepInPlace(scroller), arrive(scroller)], {
    concurrency: "unbounded",
    discard: true,
  }).pipe(Effect.scoped, Effect.as(Component.noop)),
);
