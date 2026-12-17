import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import {
  type ActionFailed,
  Actions,
  type HandlerServices,
  Hooks,
  type Uses,
} from "@usepico/kernel-api";
import type { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import type { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newestArchive } from "./marks.ts";
import type { Child, Store } from "./store.ts";

const cascadeTimeout = Duration.minutes(2);

const archive = (session: SessionId) =>
  Actions.call(LoopApi.actions.archive, { session, archived: true });

const archiveLeftBehind = ({ child, parent }: Child) =>
  Effect.gen(function* () {
    const parentMark = yield* newestArchive(parent);
    if (parentMark?.archived !== true) return;
    const childMark = yield* newestArchive(child);
    if (childMark !== undefined && childMark.seq > parentMark.seq) return;
    yield* archive(child);
  });

type Settle = (
  child: SessionId,
) => Effect.Effect<
  void,
  ActionFailed,
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof JobsApi.name>
  | Uses<typeof TranscriptApi.name>
>;

export const archiving = (store: Store, settle: Settle, forgotten: (child: SessionId) => void) => {
  const childrenOf = (parent: SessionId) => Effect.orDie(store.childrenOf(parent));
  const forget = (session: SessionId) =>
    Effect.gen(function* () {
      for (const child of yield* childrenOf(session)) {
        yield* archive(child);
        yield* settle(child);
        yield* Actions.call(LoopApi.actions.delete, { session: child });
        yield* Effect.orDie(store.forget(child));
        forgotten(child);
      }
    });
  return {
    archiveLeftBehind: Effect.flatMap(Effect.orDie(store.children), (rows) =>
      Effect.forEach(rows, archiveLeftBehind, { discard: true }),
    ),
    hooks: Effect.andThen(
      Hooks.on(
        LoopApi.hooks.archived,
        (value) =>
          Effect.as(
            value.archived
              ? Effect.flatMap(childrenOf(value.session), (all) =>
                  Effect.forEach(all, archive, { discard: true }),
                )
              : Effect.void,
            value,
          ),
        { stage: "extend", timeout: cascadeTimeout },
      ),
      Hooks.on(LoopApi.hooks.deleted, (value) => Effect.as(forget(value.session), value), {
        stage: "extend",
        timeout: cascadeTimeout,
      }),
    ),
  };
};
