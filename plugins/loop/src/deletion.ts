import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import { ActionFailed, Actions, type HookFailed, Hooks } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "./api.ts";
import { newEntry } from "./entry.ts";
import { stateOf } from "./run/run-marks.ts";

const cleanupFailed = (session: SessionId, failed: HookFailed) =>
  `pico/loop kept session ${session}: ${failed.message}. Delete it again to retry, or turn ${failed.plugin} off in pico.toml to delete the session without that plugin's cleanup.`;

export const deletion = (changed: PubSub.PubSub<SessionId>) => (session: SessionId) =>
  Effect.gen(function* () {
    yield* Hooks.run(LoopApi.hooks.deleted, { session }, { plugins: "all" }).pipe(
      Effect.catchTag("HookFailed", (failed) =>
        ActionFailed.failed(cleanupFailed(session, failed)),
      ),
    );
    return yield* Actions.call(TranscriptApi.actions.delete, { session }).pipe(
      Effect.ensuring(PubSub.publish(changed, session)),
    );
  });

export const refusal = (session: SessionId) =>
  Effect.gen(function* () {
    if ((yield* Actions.call(TranscriptApi.actions.session, { session })) === null)
      return { _tag: "NotFound" } as const;
    while (true) {
      const { state, last } = yield* stateOf(session);
      if (state._tag === "Deleting") return undefined;
      if (state._tag !== "Archived") return { _tag: "NotArchived" } as const;
      const marked = yield* Actions.call(TranscriptApi.actions.write, {
        session,
        entries: [newEntry.deleting],
        expect: { last },
      });
      if (marked._tag === "NoSession") return { _tag: "NotFound" } as const;
      if (marked._tag !== "Conflict") return undefined;
    }
  });
