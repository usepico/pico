import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import { Conversation } from "@usepico/conversation-ui/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  Daemon,
  Drafts,
  type DraftWorkspace,
  isBlank,
  noWorkspace,
  type ShownTab,
  Tabs,
} from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import { type WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import { Lists } from "./ui/draft-rows.ts";
import { SessionLists } from "./tree.ts";

export class Members extends Query.StreamService<Members>()("pico/workspaces-ui/Members", {
  success: SessionLists.fields.workspaces,
  error: Schema.String,
  persist: true,
}) {}

const feature = Conversation[Feature.TypeId].name;
const decodeProps = Schema.decodeUnknownOption(Conversation.props);

const sessionsIn = (tabs: ReadonlyArray<ShownTab>): ReadonlyArray<SessionId> =>
  tabs.flatMap((tab) =>
    tab.feature === feature
      ? Option.match(decodeProps(tab.props), {
          onNone: () => [],
          onSome: ({ session }) => [session],
        })
      : [],
  );

export const currentOf = (near: ReadonlyArray<ShownTab>): SessionId | null =>
  sessionsIn(near)[0] ?? null;

export const conversationOf = (session: SessionId): ShownTab => ({
  feature,
  props: Schema.encodeSync(Conversation.props)({ session }),
});

// How long New session waits for pico to say where the conversation in use is, before it takes the first
// workspace.
const placeAskMillis = 500;

// The session of the empty draft in use, which is the first conversation of tabs, or else of a new draft
// in the workspace of that conversation, or in the workspace chosen when that one is open. The workspace of
// a conversation is read from what the window has: the lists of workspaces, the start of its draft, and the
// sessions confirmed to be in no workspace. Only when none of them settles it, pico is asked, for a bounded
// time, whether it has the session (pico/transcript/session) and where it is (pico/workspaces/of), so that a
// conversation sent a moment ago, a child of a session in no workspace and an archived session in no
// workspace each start in no workspace, while a session pico does not have, as a discarded draft or a deleted
// session, starts in the first workspace. A draft whose first message is on its way keeps its start. A failed answer, pico being away and the
// bound all give the first workspace, as does an archived workspace. Without a conversation or a workspace
// the first workspace gets it, or none while no workspace is open. A blank draft in use keeps its workspace
// while the list has it, and else takes the one a new draft would get. It answers at once from the last
// list of workspaces, which is saved across a restart of the window and stays while pico is away. Only
// without one it waits for the first answer, so that a home that has workspaces does not get a draft
// without one, and only an answer that failed then leaves the draft without a workspace, which the page
// asks about. It can be interrupted while it waits for the list, and began runs as the new draft is begun,
// which nothing interrupts, for a caller that has to undo the draft.
export const newSession = Effect.gen(function* () {
  const drafts = yield* Drafts;
  const daemon = yield* Daemon;
  const known = yield* Effect.context<Members>();
  return <R = never>(
    tabs: ReadonlyArray<ShownTab>,
    chosen?: WorkspaceId,
    began: (session: SessionId) => Effect.Effect<void, never, R> = () => Effect.void,
  ) =>
    Effect.gen(function* () {
      const read = Members.changes({}).pipe(Stream.runHead, Effect.provideContext(known));
      const listed = yield* read;
      const failed = Option.exists(listed, AsyncResult.isFailure);
      if (failed) yield* Members.invalidate({}).pipe(Effect.provideContext(known));
      const answered = Option.flatMap(failed ? yield* read : listed, AsyncResult.value);
      const workspaces = Option.getOrElse(answered, (): SessionLists["workspaces"] => []);
      const [inUse] = sessionsIn(tabs);
      const draft = inUse === undefined ? undefined : yield* drafts.of(inUse);
      const open = (id: string | null | undefined) =>
        workspaces.find(({ workspace }) => workspace.id === id)?.workspace.id;
      const first = workspaces[0]?.workspace.id ?? null;
      const target: Effect.Effect<DraftWorkspace | null, never, Query.Cache> = Effect.gen(
        function* () {
          const chose = open(chosen);
          if (chose !== undefined) return chose;
          if (draft?.start) {
            const { workspace } = draft.start;
            return workspace === noWorkspace ? noWorkspace : (open(workspace) ?? first);
          }
          if (inUse === undefined) return first;
          const there = workspaces.find(({ sessions }) => sessions.includes(inUse));
          if (there !== undefined) return there.workspace.id;
          const held = AsyncResult.value(yield* Lists.peek({}));
          if (Option.exists(held, ({ unplaced }) => unplaced.includes(inUse))) return noWorkspace;
          const asked = yield* Effect.all(
            [
              daemon.call(TranscriptApi.actions.session, { session: inUse }),
              daemon.call(WorkspacesApi.actions.of, { session: inUse }),
            ],
            { concurrency: "unbounded" },
          ).pipe(Effect.option, Effect.timeoutOption(placeAskMillis), Effect.map(Option.flatten));
          if (Option.isNone(asked) || asked.value[0] === null) return first;
          const [, placed] = asked.value;
          return placed === null ? noWorkspace : (open(placed.id) ?? first);
        },
      );
      const workspace = yield* target;
      if (draft !== undefined && draft.start !== null && isBlank(draft)) {
        if (Option.isSome(answered) && workspace !== draft.start.workspace)
          yield* drafts.update(draft.session, (held) => ({
            ...held,
            start: held.start && { ...held.start, workspace },
          }));
        return draft.session;
      }
      const session = SessionId.make(yield* newUlid);
      yield* Effect.uninterruptible(
        Effect.andThen(drafts.begin(session, workspace), began(session)),
      );
      return session;
    });
});

// Discards each blank draft that no tab shows any more, or none did when the window started. New makes a
// draft before its tab, so one that never had a tab in this window stays.
export const discardLeft = Effect.gen(function* () {
  const drafts = yield* Drafts;
  const tabs = yield* Tabs;
  const seen = new Set<SessionId>();
  yield* drafts.all.pipe(
    Stream.take(1),
    Stream.runForEach((all) => Effect.sync(() => all.forEach(({ session }) => seen.add(session)))),
  );
  yield* Stream.zipLatest(tabs.all, drafts.all).pipe(
    Stream.runForEach(([{ near, others }, all]) =>
      Effect.gen(function* () {
        const shown = new Set(sessionsIn([...near, ...others]));
        for (const session of shown) seen.add(session);
        for (const { session } of all)
          if (seen.has(session) && !shown.has(session) && isBlank(yield* drafts.of(session))) {
            yield* drafts.discard(session);
            seen.delete(session);
          }
      }),
    ),
  );
});
