import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Actions } from "@pico/kernel-api";
import { type SessionId, TranscriptApi } from "@pico/plugin-transcript/api";
import { LoopEntry } from "./entry.ts";
import { fold, type Folded } from "./fold.ts";

const decodeEntries = Schema.decodeUnknownEffect(Schema.Array(LoopEntry));

export const catchUp = (session: SessionId, folded: Folded) =>
  Effect.gen(function* () {
    let current = folded;
    while (true) {
      const page = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        ...(current.last === null ? {} : { after: current.last }),
      });
      if (page.last === null) return { ...current, run: undefined };
      const entries = yield* Effect.orDie(decodeEntries(page.entries));
      current = entries.reduce(fold, current);
      if (entries.length === 0 || current.last === page.last) return current;
    }
  });
