// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { daemonDouble, sessionIn, settled, show, workspace } from "../test/tree.ts";
import workspacesUi from "./ui.ts";

const demo = workspace(1, "demo");

const windowOpen = (double: { readonly openers: Stream.Stream<unknown, unknown, never> }) =>
  Stream.runDrain(double.openers).pipe(Effect.forkScoped);

describe("the Chat preset", () => {
  it("is named under its plugin, shows the Sessions sidebar and one Panel, and is what a first open starts from", () => {
    const [chat] = workspacesUi.presets;
    expect([chat?.id, chat?.label, chat?.note, chat?.panels]).toStrictEqual([
      "pico/workspaces-ui/chat",
      "Chat",
      "Sessions and a new chat",
      { panel: "main" },
    ]);
    expect(
      workspacesUi.hooks
        .filter(({ hook }) => hook === "pico/ui/first-open")
        .map(({ stage, run }) => [stage, run(null)]),
    ).toStrictEqual([["extend", "pico/workspaces-ui/chat"]]);
  });

  it.effect(
    "begins one draft in the first workspace for the tab it answers, and keeps it once the window has laid the tab out",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set, drafts, chat } = double;
        yield* windowOpen(double);
        yield* show(double.layer);
        yield* set.workspaces([demo]);
        yield* settled(() => false, 50);
        const scope = yield* Scope.make();
        const tabs = yield* chat.pipe(Scope.provide(scope));
        yield* Scope.close(scope, Exit.void);
        const [tab] = tabs.main ?? [];
        expect(tab?.feature).toBe("pico/conversation-ui/conversation");
        expect((yield* drafts.of(sessionIn(tab?.props))).start?.workspace).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  it.effect("discards the draft when the window stops the preset after it began it", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set, drafts, chat } = double;
      yield* windowOpen(double);
      yield* show(double.layer);
      yield* set.workspaces([demo]);
      yield* settled(() => false, 50);
      const scope = yield* Scope.make();
      const tabs = yield* chat.pipe(Scope.provide(scope));
      const session = sessionIn(tabs.main?.[0]?.props);
      expect((yield* drafts.of(session)).start).not.toBeNull();
      yield* Scope.close(scope, Exit.interrupt());
      expect((yield* drafts.of(session)).start).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "can be stopped while it waits for the first list of workspaces, with no draft begun",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set, drafts, chat } = double;
        yield* set.holdWorkspaces(true);
        yield* windowOpen(double);
        yield* show(double.layer);
        const scope = yield* Scope.make();
        const running = yield* Effect.forkChild(chat.pipe(Scope.provide(scope)));
        yield* settled(() => false, 50);
        yield* Fiber.interrupt(running);
        yield* Scope.close(scope, Exit.interrupt());
        expect(yield* Stream.runHead(drafts.all)).toMatchObject({ value: [] });
      }).pipe(Effect.scoped),
  );
});
