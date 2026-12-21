// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Query from "effect/ui/Query";
import * as TodoUi from "@acme/todo/ui";
import { Daemon } from "@usepico/ui/client";
import { type Plugin, Plugins } from "@usepico/ui-desktop/front-end";
import { planOf, showRoots } from "@usepico/ui-desktop/roots";

const sha = (digit: string) => digit.repeat(64);

// The todo fixture's ui module, loaded from sha256 as a Plugin, over a Daemon that never answers,
// with hold as the hold of its layer.
const todoFrom = (
  sha256: string,
  hold: Effect.Effect<boolean, never, Scope.Scope> = Effect.succeed(true),
) =>
  Effect.map(
    Layer.build(
      TodoUi.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Query.layer(),
            Layer.succeed(Daemon, {
              call: () => Effect.never,
              subscribe: () => Stream.never,
            } as never),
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

const broken: Plugin = {
  _tag: "Broken",
  plugin: "acme/bad-ui" as Plugin["plugin"],
  sha256: sha("b") as Plugin["sha256"],
  problem: "the ui module of acme/bad-ui does not provide an export named 'layer'",
};

const shown = (plans: Effect.Success<ReturnType<typeof planOf>>) =>
  plans.map((plan) => (plan._tag === "Show" ? `show ${plan.feature}` : plan.text));

describe("the roots the window shows", () => {
  it.effect(
    "shows, for each plugin in list order, each Feature in its tabs that takes no props, or why it shows none, then each extra root",
    () =>
      Effect.gen(function* () {
        const todo = yield* todoFrom(sha("a"));
        const plans = yield* planOf(
          [broken, todo],
          [
            { feature: "acme/todo/item", props: { id: "1" } },
            { feature: "acme/todo/list", props: {} },
          ],
        );
        expect(shown(plans)).toStrictEqual([
          "the ui module of acme/bad-ui does not provide an export named 'layer'",
          "show acme/todo/list",
          "show acme/todo/item",
          "show acme/todo/list",
        ]);
        expect(new Set(plans.map(({ key }) => key)).size).toBe(4);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "names the Feature in place of one whose props its schema rejects, and says no plugin provides a Feature no plugin has",
    () =>
      Effect.gen(function* () {
        const todo = yield* todoFrom(sha("a"));
        const plans = yield* planOf(
          [todo],
          [
            { feature: "acme/todo/item", props: { sesion: 1 } },
            { feature: "pico/nobody/x", props: {} },
          ],
        );
        expect(shown(plans)).toStrictEqual([
          "show acme/todo/list",
          'invalid props for acme/todo/item: Missing key at ["id"]',
          "no plugin provides pico/nobody/x",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps each root's key while the plugin that provides its Feature keeps its sha256, and changes it when that changes or the plugin goes",
    () =>
      Effect.gen(function* () {
        const extra = [{ feature: "acme/todo/item", props: { id: "1" } }];
        const keys = (plugins: ReadonlyArray<Plugin>) =>
          Effect.map(planOf(plugins, extra), (plans) => plans.map(({ key }) => key));
        const before = yield* keys([yield* todoFrom(sha("a"))]);
        expect(yield* keys([yield* todoFrom(sha("a"))])).toStrictEqual(before);
        const changed = yield* keys([yield* todoFrom(sha("c"))]);
        expect(changed.filter((key) => before.includes(key))).toStrictEqual([]);
        const gone = yield* keys([]);
        expect(gone.filter((key) => before.includes(key))).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "holds the layer of each plugin it shows a root of until that root is gone, and shows no root of a plugin whose layer it may no longer hold",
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
        const list = yield* SubscriptionRef.make<ReadonlyArray<Plugin>>([]);
        const container = document.createElement("div");
        yield* showRoots(container, []).pipe(
          Effect.provideService(Plugins, Plugins.of({ plugins: SubscriptionRef.changes(list) })),
        );
        const sections = () => container.querySelectorAll('section[aria-label="Todos"]').length;
        // Lets the window's fibers run until check holds, or a thousand times.
        const settled = (check: () => boolean) =>
          Effect.yieldNow.pipe(Effect.repeat({ until: check, times: 1_000 }));

        yield* SubscriptionRef.set(list, [todo]);
        yield* settled(() => sections() === 1);
        expect(holders).toBe(1);

        yield* SubscriptionRef.set(list, []);
        yield* settled(() => sections() === 0);
        expect(holders).toBe(0);

        open = false;
        yield* SubscriptionRef.set(list, [todo]);
        yield* SubscriptionRef.set(list, [todo, todo]);
        yield* settled(() => container.children.length > 0);
        expect([sections(), container.children.length, holders]).toStrictEqual([0, 0, 0]);
      }).pipe(Effect.scoped),
  );
});
