import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import { ActionFailed, Actions, type HookFailed, Hooks } from "@usepico/kernel-api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "./api.ts";

const cleanupFailed = (session: SessionId, failed: HookFailed) =>
  `pico/loop kept session ${session}: ${failed.message}. Delete it again to retry, or turn ${failed.plugin} off in pico.toml to delete the session without that plugin's cleanup.`;

export const deletion = (changed: PubSub.PubSub<SessionId>) => (session: SessionId) =>
  Effect.gen(function* () {
    yield* Hooks.run(LoopApi.hooks.deleted, { session }).pipe(
      Effect.catchTag("HookFailed", (failed) =>
        ActionFailed.failed(cleanupFailed(session, failed)),
      ),
    );
    return yield* Actions.call(TranscriptApi.actions.delete, { session }).pipe(
      Effect.ensuring(PubSub.publish(changed, session)),
    );
  });
