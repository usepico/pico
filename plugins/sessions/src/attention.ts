import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import type { SessionId } from "@usepico/transcript/api";
import type { SessionsApi } from "./api.ts";

type Attention = typeof SessionsApi.actions.attention.output.Type;
type States = typeof LoopApi.actions.states.output.Type;

// Each count comes from one states item, so an item never shows half a change. Rows that wait
// longer come first, and rows with one since are ordered by session id.
export const attentionOf = (states: States, isChild: (session: SessionId) => boolean) => {
  let running = 0;
  const waiting: Array<Attention["waiting"][number]> = [];
  for (const { session, archived, running: runs, wait } of states) {
    if (archived || isChild(session)) continue;
    if (runs) running += 1;
    if (wait !== undefined) waiting.push({ session, ...wait });
  }
  waiting.sort((a, b) => a.since - b.since || (a.session < b.session ? -1 : 1));
  return { running, waiting } satisfies Attention;
};

export const sharedAttention = (isChild: (session: SessionId) => boolean) =>
  Stream.share(
    Stream.unwrap(
      Effect.map(Actions.subscribe(LoopApi.actions.states, {}), (states) =>
        Stream.map(states, (list) => attentionOf(list, isChild)),
      ),
    ).pipe(Stream.changes),
    { capacity: 1, strategy: "sliding", replay: 1, idleTimeToLive: Duration.infinity },
  );
