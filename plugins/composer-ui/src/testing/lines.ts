import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { Lines, View } from "@usepico/ui/client";

// Lines of a window that shows the conversation, which every send in these tests continues.
export const conversationLines = Layer.succeed(
  Lines,
  Lines.of({
    of: () => Stream.never,
    now: () =>
      Effect.succeed({
        entries: [],
        live: true,
        slot: null,
        after: null,
        version: null,
        back: View.Conversation(),
        pagers: new Map(),
        tail: null,
        heir: null,
        announcement: null,
      }),
    attach: () => Effect.void,
    entries: () => Effect.succeed([]),
    before: () => Effect.undefined,
    reveal: () => Effect.succeed(false),
    turn: () => Effect.void,
    sent: () => Effect.void,
  }),
);
