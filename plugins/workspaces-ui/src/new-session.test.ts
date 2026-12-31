// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import type { UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement } from "happy-dom";
import {
  click,
  daemonDouble,
  Device,
  newDevice,
  platform,
  send,
  sessionIn,
  settled,
  show,
  treeOf,
} from "../test/tree.ts";

import {
  idle,
  opening,
  phones,
  s1,
  s2,
  s3,
  s4,
  tab,
  tree,
  typed,
  demo,
  site,
} from "../test/drafts.ts";

describe("New in the session tree", () => {
  const pressNew = ({
    element,
    opened,
  }: {
    readonly element: DomElement;
    readonly opened: Array<{ readonly props: unknown; readonly where: string }>;
  }) =>
    Effect.gen(function* () {
      opened.length = 0;
      click(element, "nav > header > button");
      yield* settled(() => opened.length > 0);
      expect(opened).toMatchObject([
        { feature: "pico/conversation-ui/conversation", where: "reuse" },
      ]);
      return sessionIn(opened[0]?.props);
    });

  it.effect(
    "opens a new draft in the workspace of the conversation in use, a session's or a draft's, or else the first one, and the same draft while the one in use is empty",
    () =>
      Effect.gen(function* () {
        const window = yield* tree;
        const { drafts, set } = window;
        yield* set.members(site.id, [s2]);
        yield* idle;
        const workspaceOf = (session: typeof s1) =>
          Effect.map(drafts.of(session), ({ start }) => start?.workspace);
        const first = yield* pressNew(window);
        expect(yield* workspaceOf(first)).toBe(demo.id);
        yield* set.tabs([phones, tab(first)]);
        expect(yield* pressNew(window)).toBe(first);
        yield* drafts.update(first, typed("hello"));
        yield* set.tabs([phones, tab(s2), tab(first)]);
        const second = yield* pressNew(window);
        expect(second).not.toBe(first);
        expect(yield* workspaceOf(second)).toBe(site.id);
        yield* drafts.update(second, typed("later"));
        yield* set.tabs([tab(second)], [tab(s1)]);
        expect(yield* workspaceOf(yield* pressNew(window))).toBe(site.id);
        yield* set.workspaces([demo]);
        yield* idle;
        expect(yield* workspaceOf(yield* pressNew(window))).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens beside with the key that a click on a session takes for it, as a draft does",
    () =>
      Effect.gen(function* () {
        yield* platform("MacIntel");
        const { element, opened, drafts } = yield* tree;
        yield* drafts.begin(s2, demo.id);
        yield* drafts.update(s2, typed("hello"));
        yield* settled(() => treeOf(element)[0]?.length === 3);
        for (const selector of ["nav > header > button", "nav li > div > button"]) {
          opened.length = 0;
          send(element, selector, "click", { ctrlKey: true });
          yield* idle;
          expect(opened).toStrictEqual([]);
          send(element, selector, "click", { metaKey: true });
          yield* settled(() => opened.length > 0);
          expect(opened.map(({ where }) => where)).toStrictEqual(["beside"]);
        }
        expect(opened).toMatchObject([{ props: { session: s2 } }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is one entry of the + menu, and goes by the conversation of that Panel and the newest lists, in no workspace while none is open",
    () =>
      Effect.gen(function* () {
        const { openers, drafts, set } = yield* daemonDouble;
        const offered: Array<ReadonlyArray<UiPlugin.Opener>> = [];
        yield* Stream.runForEach(openers, (all) => Effect.sync(() => offered.push(all))).pipe(
          Effect.forkScoped,
        );
        yield* idle;
        const opener = offered[0]?.[0];
        if (opener === undefined) return yield* Effect.die("nothing is offered");
        expect(offered.map((all) => all.map(({ label }) => label))).toStrictEqual([
          ["New session"],
        ]);
        const first = sessionIn((yield* opening(opener, [])).props);
        expect((yield* drafts.of(first)).start).toMatchObject({ workspace: null });
        yield* set.workspaces([demo, site]);
        yield* set.members(site.id, [s1]);
        yield* idle;
        yield* drafts.begin(s2, demo.id);
        yield* set.tabs([tab(s2), tab(s1)]);
        const opened = yield* opening(opener, [tab(s1)]);
        const session = sessionIn(opened.props);
        expect(opened).toStrictEqual(tab(session));
        expect(session).not.toBe(s2);
        expect((yield* drafts.of(session)).start?.workspace).toBe(site.id);
        expect(yield* opening(opener, [phones, tab(s2)])).toStrictEqual(tab(s2));
        yield* set.workspaces([]);
        yield* idle;
        const none = sessionIn((yield* opening(opener, [])).props);
        expect((yield* drafts.of(none)).start).toMatchObject({ workspace: null });
        expect(offered).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  const offeredBy = (
    before: (daemon: Effect.Success<typeof daemonDouble>) => Effect.Effect<void> = () =>
      Effect.void,
  ) =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* before(daemon);
      const offered: Array<UiPlugin.Opener> = [];
      yield* Stream.runForEach(daemon.openers, (all) =>
        Effect.sync(() => offered.push(...all)),
      ).pipe(Effect.forkScoped);
      yield* idle;
      const opener = offered[0];
      if (opener === undefined) return yield* Effect.die("nothing is offered");
      return { ...daemon, opener };
    });

  it.effect(
    "waits for the first list of workspaces and for nothing else, so that a home that has some never gets a draft without one, whatever the titles do",
    () =>
      Effect.gen(function* () {
        const { opener, drafts, set } = yield* offeredBy(({ set }) =>
          Effect.all([
            set.holdWorkspaces(true),
            set.holdSessions(true),
            set.titlesFailure({
              _tag: "Failed",
              message: "no titles",
              invalid: true,
              mayHaveRun: true,
            }),
          ]),
        );
        yield* set.workspaces([demo]);
        const pending = yield* Effect.forkScoped(opener.open([]));
        yield* idle;
        expect(pending.pollUnsafe()).toBeUndefined();
        yield* set.holdWorkspaces(false);
        const session = sessionIn((yield* Fiber.join(pending)).props);
        expect((yield* drafts.of(session)).start?.workspace).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  it.effect("goes on with the workspaces it knows when the titles fail for good", () =>
    Effect.gen(function* () {
      const { opener, drafts, set } = yield* offeredBy();
      yield* set.titlesFailure({
        _tag: "Failed",
        message: "titles broke",
        mayHaveRun: true,
      });
      yield* set.workspaces([demo]);
      yield* idle;
      const session = sessionIn((yield* opening(opener, [])).props);
      expect((yield* drafts.of(session)).start?.workspace).toBe(demo.id);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the last list when the workspaces fail later, and leaves the draft without a workspace only when none was ever listed",
    () =>
      Effect.gen(function* () {
        const away = { _tag: "Offline", reason: "pico/server stopped" } as const;
        const { opener, drafts, set } = yield* offeredBy(({ set }) => set.workspacesFailure(away));
        const first = sessionIn((yield* opening(opener, [])).props);
        expect((yield* drafts.of(first)).start?.workspace).toBeNull();
        yield* drafts.begin(s1, demo.id);
        yield* opening(opener, [tab(s1)]);
        expect((yield* drafts.of(s1)).start?.workspace).toBe(demo.id);
        yield* set.workspacesFailure(null);
        yield* set.workspaces([demo]);
        yield* idle;
        const second = sessionIn((yield* opening(opener, [])).props);
        expect((yield* drafts.of(second)).start?.workspace).toBe(demo.id);
        yield* set.workspacesFailure(away);
        yield* idle;
        yield* drafts.update(second, typed("hello"));
        const third = sessionIn((yield* opening(opener, [tab(second)])).props);
        expect(third).not.toBe(second);
        expect((yield* drafts.of(third)).start?.workspace).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens at once from the last list when pico stops after the tree showed it, and also in a window that starts while pico is stopped",
    () =>
      Effect.gen(function* () {
        const device = yield* newDevice;
        const before = yield* daemonDouble.pipe(Effect.provideService(Device, device));
        yield* before.set.workspaces([demo]);
        const element = yield* show(before.layer);
        yield* settled(() => treeOf(element).length === 1);
        yield* before.set.holdWorkspaces(true);
        yield* idle;
        click(element, "nav > header > button");
        yield* settled(() => before.opened.length > 0);
        expect((yield* before.drafts.of(sessionIn(before.opened[0]?.props))).start?.workspace).toBe(
          demo.id,
        );
        const after = yield* daemonDouble.pipe(Effect.provideService(Device, device));
        yield* after.set.holdWorkspaces(true);
        const offered: Array<UiPlugin.Opener> = [];
        yield* Stream.runForEach(after.openers, (all) =>
          Effect.sync(() => offered.push(...all)),
        ).pipe(Effect.forkScoped);
        yield* idle;
        const opener = offered[0];
        if (opener === undefined) return yield* Effect.die("nothing is offered");
        const session = sessionIn((yield* opening(opener, [])).props);
        expect((yield* after.drafts.of(session)).start?.workspace).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes by the workspaces that exist now when the tree is not shown, as one made or archived elsewhere since the last press",
    () =>
      Effect.gen(function* () {
        const { openers, drafts, set } = yield* daemonDouble.pipe(
          Effect.provideService(Device, yield* newDevice),
        );
        const offered: Array<UiPlugin.Opener> = [];
        yield* Stream.runForEach(openers, (all) => Effect.sync(() => offered.push(...all))).pipe(
          Effect.forkScoped,
        );
        yield* idle;
        const opener = offered[0];
        if (opener === undefined) return yield* Effect.die("nothing is offered");
        const first = sessionIn((yield* opening(opener, [])).props);
        expect((yield* drafts.of(first)).start?.workspace).toBeNull();
        yield* TestClock.adjust("10 minutes");
        yield* set.workspaces([demo]);
        yield* idle;
        const second = sessionIn((yield* opening(opener, [])).props);
        expect((yield* drafts.of(second)).start?.workspace).toBe(demo.id);
        yield* set.workspaces([]);
        yield* idle;
        const third = sessionIn((yield* opening(opener, [])).props);
        expect((yield* drafts.of(third)).start?.workspace).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reuses the blank draft of a session in use, with or without a workspace, and starts another beside one that has text, in the first workspace when its own is none",
    () =>
      Effect.gen(function* () {
        const { openers, drafts, set } = yield* daemonDouble;
        const offered: Array<UiPlugin.Opener> = [];
        yield* Stream.runForEach(openers, (all) => Effect.sync(() => offered.push(...all))).pipe(
          Effect.forkScoped,
        );
        yield* set.workspaces([demo, site]);
        yield* idle;
        const opener = offered[0];
        if (opener === undefined) return yield* Effect.die("nothing is offered");
        yield* drafts.begin(s1, null);
        expect(yield* opening(opener, [tab(s1)])).toStrictEqual(tab(s1));
        yield* drafts.update(s1, typed("hello"));
        const next = sessionIn((yield* opening(opener, [tab(s1)])).props);
        expect(next).not.toBe(s1);
        expect((yield* drafts.of(next)).start?.workspace).toBe(demo.id);
        expect((yield* drafts.of(s1)).start?.workspace).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  const offering = Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const offered: Array<UiPlugin.Opener> = [];
    yield* Stream.runForEach(daemon.openers, (all) => Effect.sync(() => offered.push(...all))).pipe(
      Effect.forkScoped,
    );
    return { ...daemon, offered };
  });

  it.effect(
    "gives the blank draft in use without a workspace the first one once a workspace exists, as it is Undone after it was archived",
    () =>
      Effect.gen(function* () {
        const { offered, drafts, set } = yield* offering;
        yield* set.workspaces([]);
        yield* idle;
        const opener = offered[0];
        if (opener === undefined) return yield* Effect.die("nothing is offered");
        yield* drafts.begin(s1, null);
        yield* set.workspaces([demo]);
        yield* idle;
        expect(yield* opening(opener, [tab(s1)])).toStrictEqual(tab(s1));
        expect((yield* drafts.of(s1)).start?.workspace).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes the blank draft in use out of a workspace that is gone, into the first one, or into none",
    () =>
      Effect.gen(function* () {
        const { offered, drafts, set } = yield* offering;
        yield* set.workspaces([demo, site]);
        yield* idle;
        const opener = offered[0];
        if (opener === undefined) return yield* Effect.die("nothing is offered");
        yield* drafts.begin(s1, site.id);
        yield* set.workspaces([demo]);
        yield* idle;
        expect(yield* opening(opener, [tab(s1)])).toStrictEqual(tab(s1));
        expect((yield* drafts.of(s1)).start?.workspace).toBe(demo.id);
        yield* set.workspaces([]);
        yield* idle;
        expect(yield* opening(opener, [tab(s1)])).toStrictEqual(tab(s1));
        expect((yield* drafts.of(s1)).start?.workspace).toBeNull();
      }).pipe(Effect.scoped),
  );
});

describe("an empty draft", () => {
  it.effect(
    "goes once no tab shows it any more, or when it is emptied after that, while one that never had a tab, one with something in it and one in another Space stay",
    () =>
      Effect.gen(function* () {
        const { drafts, set } = yield* tree;
        const kept = Effect.map(
          drafts.all.pipe(Stream.take(1), Stream.runHead),
          Option.match({ onNone: () => [], onSome: (all) => all.map(({ session }) => session) }),
        );
        for (const id of [s1, s2, s3, s4]) yield* drafts.begin(id, demo.id);
        yield* drafts.update(s2, typed("hello"));
        yield* drafts.update(s1, typed("  "));
        yield* set.tabs([tab(s3)]);
        yield* idle;
        yield* set.tabs([tab(s1), tab(s2)], [tab(s3)]);
        yield* idle;
        expect(yield* kept).toStrictEqual([s1, s2, s3, s4]);
        yield* set.tabs([tab(s3)]);
        yield* idle;
        expect(yield* kept).toStrictEqual([s2, s3, s4]);
        yield* drafts.update(s2, typed(""));
        yield* idle;
        expect(yield* kept).toStrictEqual([s3, s4]);
      }).pipe(Effect.scoped),
  );

  it.effect("stays when it begins again after it went, until a tab shows it and goes", () =>
    Effect.gen(function* () {
      const { drafts, set } = yield* tree;
      yield* drafts.begin(s2, demo.id);
      yield* set.tabs([tab(s2)]);
      yield* idle;
      yield* set.tabs([]);
      yield* idle;
      expect((yield* drafts.of(s2)).start).toBeNull();
      yield* drafts.begin(s2, demo.id);
      yield* idle;
      expect((yield* drafts.of(s2)).start).not.toBeNull();
      yield* set.tabs([tab(s2)]);
      yield* idle;
      yield* set.tabs([]);
      yield* idle;
      expect((yield* drafts.of(s2)).start).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("goes at the start of a window whose tabs do not show it", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.drafts.begin(s1, demo.id);
      yield* daemon.drafts.begin(s2, demo.id);
      yield* daemon.set.tabs([tab(s2)]);
      yield* show(daemon.layer);
      yield* idle;
      expect((yield* daemon.drafts.of(s1)).start).toBeNull();
      expect((yield* daemon.drafts.of(s2)).start).not.toBeNull();
    }).pipe(Effect.scoped),
  );
});
