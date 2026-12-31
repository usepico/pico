import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Stream from "effect/Stream";
import { LoopApi } from "@usepico/loop/api";
import type { ModelRef } from "@usepico/models/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  Daemon,
  type Draft,
  DraftMessageState,
  Drafts,
  isSending,
  noWorkspace,
} from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { type FailedSend, failedSend } from "./draft.ts";

const refusals = {
  SessionDeleted: "pico deleted this session.",
  NotStored: "this device cannot store the message, so it was not sent. Retry sends it again.",
  WorkspaceNotFound: "this workspace no longer exists. Choose another one, then retry.",
  WorkspaceArchived: "this workspace is archived. Choose another one, then retry.",
  SessionInOtherWorkspace:
    "pico already put this session in the workspace shown now. Retry sends it there.",
} as const;

const inOther = DraftMessageState.Failed({ reason: refusals.SessionInOtherWorkspace });

const refused = (reason: string) => Effect.fail<FailedSend>({ reason, refused: [] });

const withModel = (model: ModelRef | null) => (draft: Draft) =>
  model !== null && Equal.equals(draft.start?.model, model) ? { ...draft, start: null } : draft;

// Makes pico have the session of a draft, with the draft's workspace, or none, and model, and then takes the
// start off the draft. Answers the id the draft has by then: when pico refuses the id as a deleted
// session's and mayMove holds, the draft moves to a new id and goes on from there. Each call can be
// repeated, so this goes on from wherever an earlier one was cut.
export const makeStart = Effect.gen(function* () {
  const daemon = yield* Daemon;
  const drafts = yield* Drafts;
  const go = (given: SessionId, mayMove: boolean): Effect.Effect<SessionId, FailedSend> =>
    Effect.gen(function* () {
      const { session, start } = yield* drafts.of(given);
      if (start === null) return session;
      const again = Effect.gen(function* () {
        if (!mayMove) return yield* refused(refusals.SessionDeleted);
        const to = yield* drafts.move(session, SessionId.make(yield* newUlid));
        if (to === session) return yield* refused(refusals.NotStored);
        return yield* go(to, mayMove);
      });
      const { workspace, model } = start;
      if (model === null) return yield* refused("no model is selected.");
      if (workspace === null) return yield* refused("no workspace is selected.");
      const opened = yield* daemon
        .call(WorkspacesApi.actions.open, {
          workspace: workspace === noWorkspace ? null : workspace,
          session,
        })
        .pipe(Effect.mapError(failedSend));
      if (opened._tag === "SessionDeleted") return yield* again;
      if (opened._tag === "SessionInOtherWorkspace")
        yield* drafts.update(session, (draft) =>
          draft.start === null
            ? draft
            : {
                ...draft,
                start: { ...draft.start, workspace: opened.workspace },
                messages: draft.messages.map((message) =>
                  message.state._tag === "Sending" ? message : { ...message, state: inOther },
                ),
              },
        );
      if (opened._tag !== "Opened") return yield* refused(refusals[opened._tag]);
      const created = yield* daemon
        .call(LoopApi.actions.create, { id: session, cwd: opened.cwd, model })
        .pipe(Effect.mapError(failedSend));
      if (created._tag === "Deleted") return yield* again;
      // A session that was there keeps its model, and the user may choose another at any time.
      let has = created._tag === "Created" ? model : null;
      for (;;) {
        const { start: left } = yield* drafts.update(session, withModel(has));
        if (left === null || left.model === null) return session;
        const set = yield* daemon
          .call(LoopApi.actions["set-model"], { session, model: left.model })
          .pipe(Effect.mapError(failedSend));
        if (set._tag === "NoSession") return yield* refused(`no session ${session}`);
        has = left.model;
      }
    });
  return go;
});

const isStuck = (draft: Draft) =>
  draft.start !== null && draft.messages.length > 0 && !isSending(draft);

// pico may have made a session whose window never heard of it. Starts each such draft again once pico
// lists its session, so that its conversation shows before the user retries.
export const startListed = (start: Effect.Success<typeof makeStart>) =>
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const drafts = yield* Drafts;
    yield* drafts.all.pipe(
      Stream.map((all) => all.filter(isStuck).map(({ session, start }) => ({ session, start }))),
      Stream.changesWith((a, b) => Equal.equals(a, b)),
      Stream.switchMap((stuck) =>
        stuck.length === 0
          ? Stream.empty
          : daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(
              Stream.mapEffect((sessions) =>
                Effect.forEach(
                  stuck.filter(({ session }) => sessions.some(({ id }) => id === session)),
                  ({ session }) => Effect.ignore(start(session, false)),
                ),
              ),
              Stream.catch(() => Stream.empty),
            ),
      ),
      Stream.runDrain,
    );
  });
