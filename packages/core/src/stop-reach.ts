import * as Effect from "effect/Effect";
import { NotDescendant, type SessionId } from "@pico/plugin-api";
import { CurrentRun } from "./open-run.ts";
import type { Store } from "./store.ts";

export const withinReach = (store: Store["Service"]) => (target: SessionId) =>
  Effect.gen(function* () {
    const caller = yield* CurrentRun;
    if (caller === undefined) return;
    const lineage = yield* store.lineage(target);
    if (lineage.length === 0) return;
    if (!lineage.includes(caller.session))
      return yield* new NotDescendant({ session: target, caller: caller.session });
  });
