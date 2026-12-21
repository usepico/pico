// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as TodoUi from "@acme/todo/ui";
import { Daemon } from "@usepico/ui/client";
import { LayoutLive, type OpenRequest, type Plugin } from "@usepico/ui-desktop/front-end";
import { makeTabRoots, planRoot } from "@usepico/ui-desktop/roots";

const sha = (digit: string) => digit.repeat(64);

// The todo fixture's ui module, loaded from sha256 as a Plugin, over a Daemon whose acme/todo/watch
// answers todos once, with the window's Layout sending its requests to requests, and with hold as
// the hold of its layer.
const todoFrom = (
  sha256: string,
  hold: Effect.Effect<boolean, never, Scope.Scope> = Effect.succeed(true),
  todos: ReadonlyArray<{ readonly id: string; readonly text: string }> = [],
  requests?: Queue.Enqueue<OpenRequest>,
) =>
  Effect.map(
    Effect.flatMap(
      requests === undefined ? Queue.unbounded<OpenRequest>() : Effect.succeed(requests),
      (sent) =>
        Layer.build(
          TodoUi.layer.pipe(
            Layer.provide(
              Layer.mergeAll(
                Query.layer(),
                LayoutLive(sent),
                Layer.succeed(Daemon, {
                  call: () => Effect.never,
                  subscribe: () => Stream.concat(Stream.make(todos), Stream.never),
                } as never),
              ),
            ),
          ),
        ),
    ),
    (context): Plugin => ({
      _tag: "Loaded",
      plugin: "acme/todo" as Plugin["plugin"],
      sha256: sha256 as Plugin["sha256"],
      context,
      tabs: TodoUi.tabs,
      hold,
    }),
  );

const shown = (plan: Effect.Success<ReturnType<typeof planRoot>>) =>
  plan._tag === "Show" ? `show ${plan.feature}` : plan.text;

// Lets the window's fibers run until check holds, or a thousand times.
const settled = (check: () => boolean) =>
  Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

describe("the content of a tab", () => {
  it.effect(
    "is the Feature with its props, the Feature named in place of one whose props its schema rejects, or that no plugin provides it",
    () =>
      Effect.gen(function* () {
        const todo = yield* todoFrom(sha("a"));
        const plans = yield* Effect.forEach(
          [
            { feature: "acme/todo/item", props: { id: "1" } },
            { feature: "acme/todo/item", props: { sesion: 1 } },
            { feature: "pico/nobody/x", props: {} },
          ],
          (tab) => planRoot([todo], tab),
        );
        expect(plans.map(shown)).toStrictEqual([
          "show acme/todo/item",
          'invalid props for acme/todo/item: Missing key at ["id"]',
          "no plugin provides pico/nobody/x",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its key while the plugin that provides its Feature keeps its sha256, and changes it when that changes or the plugin goes",
    () =>
      Effect.gen(function* () {
        const tab = { feature: "acme/todo/item", props: { id: "1" } };
        const key = (plugins: ReadonlyArray<Plugin>) =>
          Effect.map(planRoot(plugins, tab), ({ key }) => key);
        const before = yield* key([yield* todoFrom(sha("a"))]);
        expect(yield* key([yield* todoFrom(sha("a"))])).toBe(before);
        expect(yield* key([yield* todoFrom(sha("c"))])).not.toBe(before);
        expect(yield* key([])).not.toBe(before);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks the window's layout to open what a plugin component opens with Layout.open, naming the tab it runs in",
    () =>
      Effect.gen(function* () {
        const requests = yield* Queue.unbounded<OpenRequest>();
        const todo = yield* todoFrom(
          sha("a"),
          undefined,
          [{ id: "1", text: "buy milk" }],
          requests,
        );
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/todo/list", props: {} });
        yield* roots.showPlugins([todo]);
        const milk = () =>
          [...element.querySelectorAll("button")].find((b) => b.textContent === "buy milk");
        yield* settled(() => milk() !== undefined);
        milk()?.click();
        expect(yield* Queue.take(requests)).toStrictEqual({
          feature: "acme/todo/item",
          props: { id: "1" },
          where: "beside",
          caller: "t1",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its element and state while its key stays, and holds its plugin's layer until the tab is gone",
    () =>
      Effect.gen(function* () {
        let open = true;
        let holders = 0;
        const todo = yield* todoFrom(
          sha("a"),
          Effect.acquireRelease(
            Effect.sync(() => {
              if (open) holders += 1;
              return open;
            }),
            (held) =>
              Effect.sync(() => {
                if (held) holders -= 1;
              }),
          ),
        );
        const roots = yield* makeTabRoots;
        const element = roots.elementOf("t1");
        document.body.append(element);
        yield* roots.show("t1", { feature: "acme/todo/list", props: {} });
        yield* roots.showPlugins([todo]);
        const input = () => element.querySelector("input");
        yield* settled(() => input() !== null);
        const typed = input();
        if (typed !== null) typed.value = "half";
        expect(holders).toBe(1);

        yield* roots.showPlugins([todo]);
        expect([roots.elementOf("t1") === element, input() === typed, holders]).toStrictEqual([
          true,
          true,
          1,
        ]);

        yield* roots.showPlugins([]);
        yield* settled(() => element.textContent === "no plugin provides acme/todo/list");
        expect(holders).toBe(0);

        open = false;
        yield* roots.showPlugins([todo]);
        expect([element.textContent, holders]).toStrictEqual(["", 0]);

        open = true;
        yield* roots.showPlugins([todo]);
        yield* settled(() => input() !== null);
        yield* roots.keepOnly(() => false);
        expect([element.isConnected, holders]).toStrictEqual([false, 0]);
      }).pipe(Effect.scoped),
  );
});
