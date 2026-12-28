import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions, type HandlerServices, Hooks, type Uses } from "@usepico/kernel-api";
import type { JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import type { Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";
import { newestArchive } from "./marks.ts";

const cascadeTimeout = Duration.minutes(2);
const deleteTries = 3;

type Services =
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof JobsApi.name>
  | Uses<typeof TranscriptApi.name>;

interface Family {
  readonly childrenOf: (
    parent: SessionId,
  ) => Effect.Effect<ReadonlyArray<SessionId>, ActionFailed, Services>;
  readonly forgetDeleted: (child: SessionId) => Effect.Effect<void, ActionFailed, Services>;
  readonly leaving: (session: SessionId) => Effect.Effect<void, ActionFailed, Services>;
}

export const archiving = ({ childrenOf, forgetDeleted, leaving }: Family) => {
  const archiveChildren = (
    parent: SessionId,
    cutoff: Seq,
  ): Effect.Effect<void, ActionFailed, Services> =>
    Effect.gen(function* () {
      for (const child of yield* childrenOf(parent)) {
        const answer = yield* Actions.call(LoopApi.actions.archive, {
          session: child,
          archived: true,
          unchangedSince: cutoff,
        });
        if (answer._tag !== "Unchanged") continue;
        const mark = yield* newestArchive(child);
        if (mark?.archived === true && mark.seq <= cutoff) yield* archiveChildren(child, cutoff);
      }
    });
  const cascade = (parent: SessionId) =>
    Effect.gen(function* () {
      const mark = yield* newestArchive(parent);
      if (mark?.archived === true) yield* archiveChildren(parent, mark.cutoff);
    });
  const deleteChild = (child: SessionId) =>
    Effect.gen(function* () {
      for (let tried = 0; tried < deleteTries; tried += 1) {
        yield* Actions.call(LoopApi.actions.archive, { session: child, archived: true });
        const deleted = yield* Actions.call(LoopApi.actions.delete, { session: child });
        if (deleted._tag !== "NotArchived") return yield* forgetDeleted(child);
      }
      return yield* ActionFailed.failed(
        `pico/sessions could not delete child session ${child}: a send unarchived it before each of ${deleteTries} deletes`,
      );
    });
  return Effect.gen(function* () {
    yield* Hooks.on(LoopApi.hooks.archived, (value) => Effect.as(cascade(value.session), value), {
      stage: "extend",
      timeout: cascadeTimeout,
    });
    yield* Hooks.on(
      LoopApi.hooks.deleted,
      (value) =>
        Effect.gen(function* () {
          for (const child of yield* childrenOf(value.session)) yield* deleteChild(child);
          yield* leaving(value.session);
          return value;
        }),
      { stage: "extend", timeout: cascadeTimeout },
    );
    return { deleteChild };
  });
};
