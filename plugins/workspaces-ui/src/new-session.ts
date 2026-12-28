import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import { Conversation } from "@usepico/conversation-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { Drafts, isBlank, type ShownTab, Tabs } from "@usepico/ui/client";
import { newUlid } from "@usepico/ulid";
import type { SessionLists } from "./tree.ts";
import { Lists } from "./ui/draft-rows.ts";

type Workspaces = SessionLists["workspaces"];

export const hasWorkspace = (
  workspaces: Workspaces,
): workspaces is readonly [Workspaces[number], ...Workspaces] => workspaces.length > 0;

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
// in the workspace of that conversation. Without either, the first workspace gets it. null while no
// workspace is open.
export const newSession = Drafts.useSync(
  (drafts) => (tabs: ReadonlyArray<ShownTab>) =>
    Effect.gen(function* () {
      const lists = AsyncResult.value(yield* Lists.peek({}));
      const workspaces = Option.match(lists, {
        onNone: () => [],
        onSome: (each) => each.workspaces,
      });
      if (!hasWorkspace(workspaces)) return null;
      const [inUse] = sessionsIn(tabs);
      const draft = inUse === undefined ? undefined : yield* drafts.of(inUse);
      if (draft !== undefined && draft.start !== null && isBlank(draft)) return draft.session;
      const { workspace } =
        workspaces.find(({ workspace, sessions }) =>
          draft?.start
            ? workspace.id === draft.start.workspace
            : inUse !== undefined && sessions.includes(inUse),
        ) ?? workspaces[0];
      const session = SessionId.make(yield* newUlid);
      yield* drafts.begin(session, workspace.id);
      return session;
    }),
);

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
