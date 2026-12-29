import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Query from "effect/ui/Query";
import { Conversation } from "@usepico/conversation-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { Drafts, isBlank, type ShownTab, Tabs } from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import type { WorkspaceId } from "@usepico/workspaces/api";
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

// The session of the empty draft in use, which is the first conversation of tabs, or else of a new draft
// in the workspace of that conversation, or in the workspace chosen when that one is open. Without either,
// the first workspace gets it, or none while no workspace is open. A blank draft in use keeps its workspace
// while the list has it, and else takes the one a new draft would get. It answers at once from the last
// list of workspaces, which is saved across a restart of the window and stays while pico is away. Only
// without one it waits for the first answer, so that a home that has workspaces does not get a draft
// without one, and only an answer that failed then leaves the draft without a workspace, which the page
// asks about. It can be interrupted while it waits for the list, and began runs as the new draft is begun,
// which nothing interrupts, for a caller that has to undo the draft.
export const newSession = Effect.gen(function* () {
  const drafts = yield* Drafts;
  const members = yield* Effect.context<Members>();
  return <R = never>(
    tabs: ReadonlyArray<ShownTab>,
    chosen?: WorkspaceId,
    began: (session: SessionId) => Effect.Effect<void, never, R> = () => Effect.void,
  ) =>
    Effect.gen(function* () {
      const read = Members.changes({}).pipe(Stream.runHead, Effect.provideContext(members));
      const first = yield* read;
      const failed = Option.exists(first, AsyncResult.isFailure);
      if (failed) yield* Members.invalidate({}).pipe(Effect.provideContext(members));
      const answered = Option.flatMap(failed ? yield* read : first, AsyncResult.value);
      const workspaces = Option.getOrElse(answered, (): SessionLists["workspaces"] => []);
      const [inUse] = sessionsIn(tabs);
      const draft = inUse === undefined ? undefined : yield* drafts.of(inUse);
      const found =
        workspaces.find(({ workspace }) => workspace.id === chosen) ??
        workspaces.find(({ workspace, sessions }) =>
          draft?.start
            ? workspace.id === draft.start.workspace
            : inUse !== undefined && sessions.includes(inUse),
        ) ??
        workspaces[0];
      if (draft !== undefined && draft.start !== null && isBlank(draft)) {
        const workspace = found?.workspace.id ?? null;
        if (Option.isSome(answered) && workspace !== draft.start.workspace)
          yield* drafts.update(draft.session, (held) => ({
            ...held,
            start: held.start && { ...held.start, workspace },
          }));
        return draft.session;
      }
      const session = SessionId.make(yield* newUlid);
      yield* Effect.uninterruptible(
        Effect.andThen(drafts.begin(session, found?.workspace.id ?? null), began(session)),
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
