import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import type * as Query from "effect/ui/Query";
import { ActionName } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { TitlesApi } from "@usepico/titles/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { UnreadApi } from "@usepico/unread/api";
import { KeysUi } from "@usepico/keys-ui/api";
import { PaletteUi } from "@usepico/palette-ui/api";
import { Daemon, type DaemonFailed, Drafts, FirstOpen, Icons, UiPlugin } from "@usepico/ui/client";
import { type Workspace, WorkspacesApi } from "@usepico/workspaces/api";
import { MentionsUi } from "@usepico/mentions-ui/api";
import {
  SessionRow,
  SessionTree,
  sessionMentionsType,
  sessionsType,
  WorkspacesUi,
  workspacesType,
} from "./api.ts";
import { conversationOf, discardLeft, Members, newSession } from "./new-session.ts";
import { type SessionLists, statesAsMarks } from "./tree.ts";
import { sessionStates } from "./ui/times/states.ts";
import { clock } from "./ui/times/clock.ts";
import { draftRows, groups, Lists } from "./ui/draft-rows.ts";
import { editWorkspace } from "./ui/edit-workspace.ts";
import { failedText, isMissing } from "./ui/failed.ts";
import { menuCommands } from "./ui/menu/menu-commands.ts";
import { commands, current, discarded } from "./ui/commands.ts";
import { type Marked, Marks } from "./ui/marks/marks.ts";
import { newSessionCommand } from "./ui/new-session-command.ts";
import { sessionMentions } from "./ui/mention/mention.ts";
import { paletteSources } from "./ui/palette.ts";
import { archived, used } from "./ui/mention/session-lookup.ts";
import { OwnRow } from "./ui/rows.ts";
import { folds } from "./ui/folds/folds.ts";
import { grouping } from "./ui/grouping/grouping-state.ts";
import { Changes } from "./ui/pins/changes.ts";
import { pins } from "./ui/pins/pins.ts";
import { pages } from "./ui/pages/pages.ts";
import { Tree } from "./ui/tree.ts";
import { withUnplaced } from "./ui/unplaced/unplaced.ts";

declare module "@usepico/ui/client" {
  interface PluginIcons {
    "pico-workspaces-ui-grouping": true;
    "pico-workspaces-ui-pin": true;
  }
}

const searchGroups = [
  { type: ActionName.make(sessionsType), title: "Sessions" },
  { type: ActionName.make(workspacesType), title: "Workspaces" },
];

const orWhenMissing =
  <B, E extends DaemonFailed>(fallback: () => Stream.Stream<B, DaemonFailed>) =>
  <A>(stream: Stream.Stream<A, E>): Stream.Stream<A | B, DaemonFailed> =>
    stream.pipe(
      Stream.catch((failed: DaemonFailed) =>
        isMissing(failed) ? fallback() : Stream.fail(failed),
      ),
    );

type InWorkspace = SessionLists["workspaces"][number];
type Pair = SessionLists["children"][number];

const members = Members.toLayer(
  Daemon.useSync((daemon) => () => {
    const inWorkspace = (workspace: Workspace): Stream.Stream<InWorkspace, DaemonFailed> =>
      daemon
        .subscribe(WorkspacesApi.actions.sessions, { workspace: workspace.id })
        .pipe(Stream.map((sessions) => ({ workspace, sessions })));
    return daemon.subscribe(WorkspacesApi.actions.watch, {}).pipe(
      Stream.switchMap((open) =>
        open.length === 0
          ? Stream.succeed<ReadonlyArray<InWorkspace>>([])
          : Stream.zipLatestAll(...open.map(inWorkspace)),
      ),
      Stream.mapError(failedText),
    );
  }),
);

const lists = Lists.toLayer(
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    const shared = yield* Effect.context<Members>();
    return () => {
      // The saved list of Members stays while pico is away and across a restart of the window. A failure of
      // the workspaces fails the tree, though an earlier list is still held.
      const workspaces = Members.changes({}).pipe(
        Stream.provideContext(shared),
        Stream.flatMap((result) =>
          AsyncResult.isFailure(result)
            ? Option.match(AsyncResult.error(result), {
                onSome: (message) => Stream.fail(message),
                onNone: () => Stream.empty,
              })
            : Option.match(AsyncResult.value(result), {
                onSome: (list) => Stream.succeed(list),
                onNone: () => Stream.empty,
              }),
        ),
      );
      // pico/sessions forgets a child only when the child is deleted, so it stays a child.
      const children = daemon.subscribe(SessionsApi.actions.children, {}).pipe(
        Stream.mapAccum(
          () => new Map<SessionId, Pair>(),
          (held, pairs) => {
            const next = new Map(held);
            for (const pair of pairs) next.set(pair.child, pair);
            return [next, [[...next.values()]]] as const;
          },
        ),
      );
      // Without a plugin that gives titles, the sessions pico has are the list, each as "Session". The
      // sessions list anew at each connection, and each list asks for the titles again, so the tree
      // returns to them when the plugin is back without waiting for the query to be built again.
      const named = daemon.subscribe(TitlesApi.actions.list, {});
      const asSession = (sessions: ReadonlyArray<{ readonly id: SessionId }>) =>
        sessions.map(({ id }) => ({ session: id, title: "Session" }));
      const titles = named.pipe(
        orWhenMissing(() =>
          daemon
            .subscribe(TranscriptApi.actions.sessions, {})
            .pipe(
              Stream.switchMap((sessions) =>
                named.pipe(orWhenMissing(() => Stream.succeed(asSession(sessions)))),
              ),
            ),
        ),
      );
      return Stream.unwrap(
        Effect.map(Lists.peek({}), (saved) =>
          Stream.zipLatestAll(
            workspaces,
            Stream.mapError(children, failedText),
            Stream.mapError(titles, failedText),
          ).pipe(
            Stream.map(([workspaces, children, titles]) => ({
              workspaces,
              children,
              titles,
              unplaced: [],
            })),
            withUnplaced(daemon, Option.getOrUndefined(AsyncResult.value(saved))?.unplaced),
          ),
        ),
      );
    };
  }),
);

// pico/unread gives the marks. Without it the tree marks only the sessions that wait for the user or run,
// from pico/loop/states, which it reads for marks only then, as it sends every session at each change. Any
// other failure leaves the marks known so far. A subscription ends at its first failure, so after
// one the list of sessions, which comes anew at each connection, asks again.
const marks = Marks.toLayer(
  Daemon.useSync((daemon) => () => {
    const marked = daemon
      .subscribe(UnreadApi.actions.list, {})
      .pipe(Stream.map((rows) => rows.map(({ session, mark }) => ({ session, mark }))));
    const known = Stream.concat(
      Stream.fromEffect(
        Effect.map(Marks.peek({}), (marks) => AsyncResult.getOrElse(marks, (): Marked => [])),
      ),
      Stream.never,
    );
    const ask = marked.pipe(
      Stream.catch((failed) =>
        isMissing(failed)
          ? daemon.subscribe(LoopApi.actions.states, {}).pipe(
              Stream.map(statesAsMarks),
              Stream.catch(() => known),
            )
          : known,
      ),
    );
    const asked = marked.pipe(
      Stream.catch(() =>
        daemon.subscribe(TranscriptApi.actions.sessions, {}).pipe(Stream.switchMap(() => ask)),
      ),
    );
    return asked.pipe(Stream.mapError(failedText));
  }),
);

const openers = Stream.unwrap(
  Effect.gen(function* () {
    const open = yield* newSession;
    const cache = yield* Effect.context<Query.Cache>();
    const opener: UiPlugin.Opener = {
      label: "New session",
      open: (panel) => Effect.map(open(panel), conversationOf).pipe(Effect.provideContext(cache)),
    };
    // The stream also watches the workspaces for as long as it runs, so that a press reads the list as it is now
    // and not the one saved when nothing watched.
    return Stream.concat(Stream.make([opener]), Stream.drain(Members.changes({})));
  }),
).pipe(Stream.provide(members));

const starting = newSessionCommand(members);

// The chat begins a draft for its tab, which is discarded again when the window does not lay the preset out.
const chat = UiPlugin.preset({
  id: "pico/workspaces-ui/chat",
  label: "Chat",
  note: "Sessions and a new chat",
  sidebar: SessionTree,
  panels: { panel: "main" },
  tabs: Effect.gen(function* () {
    const drafts = yield* Drafts;
    const open = yield* newSession;
    const session = yield* open([], undefined, (begun) =>
      Effect.addFinalizer((exit) => (Exit.isSuccess(exit) ? Effect.void : drafts.discard(begun))),
    );
    return { main: [conversationOf(session)] };
  }).pipe(Effect.provide(members)),
});

const treeSources = Layer.mergeAll(
  marks,
  pins,
  Changes.layer,
  sessionStates,
  grouping,
  Layer.provideMerge(lists, members),
);

const searchable = archived.pipe(
  Layer.provideMerge(Layer.mergeAll(draftRows, used, sessionStates)),
  Layer.provideMerge(Layer.provideMerge(lists, members)),
);

export default UiPlugin.define(WorkspacesUi, {
  // The tree draws a row through the Feature host, so that a plugin's replacement of SessionRow wins over this one.
  features: Layer.merge(SessionTree.toLayer(Tree), SessionRow.toLayer(OwnRow)).pipe(
    Layer.provide([
      Layer.provideMerge(
        Layer.mergeAll(groups, commands, menuCommands),
        Layer.provideMerge(draftRows, treeSources),
      ),
      discarded,
      current,
      clock,
      folds,
      pages,
    ]),
    Layer.merge(Layer.effectDiscard(Effect.forkScoped(discardLeft))),
    Layer.merge(editWorkspace),
    Layer.merge(Layer.mergeAll(paletteSources, sessionMentions).pipe(Layer.provide(searchable))),
  ),
  openers,
  commands: [starting],
  presets: [chat],
  hooks: [
    Icons.on("init", (icons) => ({
      ...icons,
      "pico-workspaces-ui-grouping": {
        paint: "stroke",
        paths: ["M3 6h18", "M7 12h10", "M10 18h4"],
      },
      "pico-workspaces-ui-pin": { paint: "stroke", paths: ["M9 3h6l-1 7 4 4H6l4-4z", "M12 14v7"] },
    })),
    FirstOpen.on("extend", () => chat.id),
    KeysUi.hooks.bindings.on("extend", (all) => [
      ...all,
      { key: "Mod+N", command: starting.id, sidebar: SessionTree[Feature.TypeId].name },
    ]),
    MentionsUi.hooks.sources.on("extend", (all) => [
      ...all,
      { type: ActionName.make(sessionMentionsType), title: "Sessions", order: 3 },
    ]),
    PaletteUi.hooks.sources.on("extend", (all) => [...searchGroups, ...all]),
    PaletteUi.hooks["new-tab"].on("extend", (all) => [...searchGroups, ...all]),
  ],
  sidebars: [SessionTree],
  tabs: [SessionTree],
  titles: [UiPlugin.title(SessionTree, "Sessions")],
});
