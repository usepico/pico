import * as Effect from "effect/Effect";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import { SessionId } from "@usepico/transcript/api";
import { announcing } from "./announcing.ts";
import { arrive } from "./arrive.ts";
import { holding } from "./hold.ts";
import { keepInPlace } from "../motion.ts";
import { focusingForEdit, honouringHeir, turning } from "./turning.ts";

// What the conversation does on its scroller: keeps a step button where it is when its detail opens, brings
// a row into view when a place names it, and keeps the text being read where it is, all through one hold.
export const Scroller = Mount.make(
  "pico/conversation-ui/Scroller",
  { args: { session: SessionId } },
  (scroller: HTMLElement, { session }) =>
    Effect.gen(function* () {
      const hold = yield* holding(scroller);
      yield* Effect.all(
        [
          keepInPlace(scroller, hold),
          arrive(scroller, session, hold),
          turning(scroller),
          focusingForEdit(scroller),
          honouringHeir(scroller, session),
          announcing(scroller, session),
        ],
        {
          concurrency: "unbounded",
          discard: true,
        },
      );
      return Component.noop;
    }).pipe(Effect.scoped),
);
