// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { daemonDouble, sessionId, sessionIn, settled, show, workspace } from "../test/tree.ts";
import workspacesUi from "./ui.ts";

const s1 = sessionId(1);
const [demo, site] = [workspace(1, "demo"), workspace(2, "site")];

// The window keeps the openers running, which is what keeps the list of workspaces current.
const windowOpen = (double: { readonly openers: Stream.Stream<unknown, unknown, never> }) =>
  Stream.runDrain(double.openers).pipe(Effect.forkScoped);

const tab = (session: string) => ({
  feature: "pico/conversation-ui/conversation",
  props: { session },
});

describe("the command that opens a new session", () => {
  it("is named under its plugin and bound to Mod+N for the Sessions sidebar", () => {
    const [command] = workspacesUi.commands;
    expect([command?.id, command?.label]).toStrictEqual([
      "pico/workspaces-ui/new-session",
      "New session",
    ]);
    const bindings = workspacesUi.hooks
      .filter(({ hook }) => hook === "pico/keys-ui/bindings")
      .flatMap(({ run }) => run([]) as ReadonlyArray<unknown>);
    expect(bindings).toStrictEqual([
      {
        key: "Mod+N",
        command: "pico/workspaces-ui/new-session",
        sidebar: "pico/workspaces-ui/tree",
      },
    ]);
  });

  it.effect(
    "opens a new draft in the workspace of the conversation in use, in the Panel in use, and a draft without a workspace while none is open",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set, drafts, newSession } = double;
        yield* windowOpen(double);
        yield* show(double.layer);
        const none = yield* newSession;
        expect((yield* drafts.of(sessionIn(none.props))).start?.workspace).toBeNull();
        yield* set.workspaces([demo, site]);
        yield* set.members(site.id, [s1]);
        yield* settled(() => false, 50);
        yield* set.tabs([tab(s1)]);
        const opened = yield* newSession;
        expect(opened).toMatchObject({ feature: tab(s1).feature, where: "tab" });
        const session = sessionIn(opened.props);
        expect(session).not.toBe(s1);
        expect((yield* drafts.of(session)).start?.workspace).toBe(site.id);
      }).pipe(Effect.scoped),
  );

  it.effect("starts in a workspace that was opened while the window was already open", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set, drafts, newSession } = double;
      yield* windowOpen(double);
      yield* show(double.layer);
      yield* set.tabs([]);
      const before = yield* newSession;
      expect((yield* drafts.of(sessionIn(before.props))).start?.workspace).toBeNull();
      yield* set.workspaces([demo]);
      yield* settled(() => false, 50);
      yield* set.tabs([tab(sessionIn(before.props))]);
      const opened = yield* newSession;
      expect((yield* drafts.of(sessionIn(opened.props))).start?.workspace).toBe(demo.id);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "starts from the tabs of the Panel in use, so that an empty draft in another Panel is left alone",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set, drafts, newSession } = double;
        yield* windowOpen(double);
        yield* show(double.layer);
        yield* set.workspaces([demo]);
        yield* settled(() => false, 50);
        const waiting = sessionId(7);
        yield* drafts.begin(waiting, demo.id);
        const phones = { feature: "acme/phones/list", props: {} };
        yield* set.tabs([phones, tab(waiting)], [], [phones]);
        const opened = yield* newSession;
        expect(sessionIn(opened.props)).not.toBe(waiting);
        yield* set.tabs([tab(waiting), phones], [], [tab(waiting)]);
        expect(sessionIn((yield* newSession).props)).toBe(waiting);
      }).pipe(Effect.scoped),
  );

  it.effect("waits for the first list of workspaces when it is pressed before one has come", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set, newSession } = double;
      yield* set.holdWorkspaces(true);
      yield* windowOpen(double);
      yield* show(double.layer);
      const pressed = yield* Effect.forkChild(newSession);
      yield* settled(() => false, 50);
      yield* set.workspaces([demo]);
      yield* set.holdWorkspaces(false);
      expect(sessionIn((yield* Fiber.join(pressed)).props)).toBeTypeOf("string");
    }).pipe(Effect.scoped),
  );
});
