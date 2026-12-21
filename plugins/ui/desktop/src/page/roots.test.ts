import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Query from "effect/ui/Query";
import * as TodoUi from "@acme/todo/ui";
import { Daemon } from "@usepico/ui/client";
import type { Plugin } from "@usepico/ui-desktop/front-end";
import { planOf } from "@usepico/ui-desktop/roots";

const sha = (digit: string) => digit.repeat(64);

// The todo fixture's ui module, loaded from sha256 as a Plugin, over a Daemon this test never uses.
const todoFrom = (sha256: string) =>
  Effect.map(
    Layer.build(
      TodoUi.layer.pipe(
        Layer.provide(
          Layer.mergeAll(
            Query.layer(),
            Layer.succeed(Daemon, {
              call: () => Effect.die("unused"),
              subscribe: () => Effect.die("unused"),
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
      hold: Effect.succeed(true),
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
});
