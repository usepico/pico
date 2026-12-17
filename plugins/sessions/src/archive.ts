import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions, type HandlerServices, Hooks, type Uses } from "@usepico/kernel-api";
import type { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import type { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newestArchive } from "./marks.ts";
import type { Store } from "./store.ts";

const cascadeTimeout = Duration.minutes(2);
const deleteTries = 3;

type Forget = (
  session: SessionId,
) => Effect.Effect<
  void,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof JobsApi.name>
  | Uses<typeof TranscriptApi.name>
>;

export const archiving = (store: Store, forget: Forget) => {
  const childrenOf = (parent: SessionId) => Effect.orDie(store.childrenOf(parent));
  const cascade = (parent: SessionId) =>
    Effect.gen(function* () {
      const mark = yield* newestArchive(parent);
      if (mark?.archived !== true) return;
      for (const child of yield* childrenOf(parent))
        yield* Actions.call(LoopApi.actions.archive, {
          session: child,
          archived: true,
          unchangedSince: mark.seq,
        });
    });
  const deleteChild = (child: SessionId) =>
    Effect.gen(function* () {
      for (let tried = 0; tried < deleteTries; tried += 1) {
        yield* Actions.call(LoopApi.actions.archive, { session: child, archived: true });
        const deleted = yield* Actions.call(LoopApi.actions.delete, { session: child });
        if (deleted._tag === "NotFound") yield* forget(child);
        if (deleted._tag !== "NotArchived") return;
      }
      return yield* ActionFailed.failed(
        `pico/sessions could not delete child session ${child}: a send unarchived it before each of ${deleteTries} deletes`,
      );
    });
  return Effect.andThen(
    Hooks.on(LoopApi.hooks.archived, (value) => Effect.as(cascade(value.session), value), {
      stage: "extend",
      timeout: cascadeTimeout,
    }),
    Hooks.on(
      LoopApi.hooks.deleted,
      (value) =>
        Effect.gen(function* () {
          for (const child of yield* childrenOf(value.session)) yield* deleteChild(child);
          yield* forget(value.session);
          return value;
        }),
      { stage: "extend", timeout: cascadeTimeout },
    ),
  );
};
