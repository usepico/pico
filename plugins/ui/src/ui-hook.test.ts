import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { warningsInto } from "@usepico/kernel/testing";
import { UiHook, UiPlugin } from "@usepico/ui/client";

const ListUi = UiPlugin.api("acme/list", {
  hooks: {
    items: UiHook.define({
      description: "The items a list shows.",
      value: Schema.Array(Schema.String),
      onFailure: "skip",
      check: ({ plugin, output }) =>
        output.includes("forbidden") ? `added forbidden, which ${plugin} may not` : undefined,
    }),
    other: UiHook.define({
      description: "Another list.",
      value: Schema.Array(Schema.String),
      onFailure: "skip",
    }),
  },
});

const items = ListUi.hooks.items;

const appending = (plugin: string, stage: UiHook.Stage, item: string, hook = items) => ({
  ...hook.on(stage, (value) => [...value, item]),
  plugin,
});

const placed = (plugin: string, handler: UiHook.Handler) => ({ ...handler, plugin });

// Runs the items hook through its runner on each of values, with the handlers the window has loaded
// and then each later set in turn, and answers every value the runner gives and each warning.
const run = (
  values: ReadonlyArray<ReadonlyArray<string>>,
  ...sets: ReadonlyArray<ReadonlyArray<UiPlugin.Contributions["handlers"][number]>>
) =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const [first = [], ...later] = sets;
    const loaded = yield* SubscriptionRef.make<UiPlugin.Contributions>({
      handlers: first,
      commands: [],
      sidebars: [],
      tabs: [],
    });
    const runner = yield* items.runner.pipe(
      Effect.provideService(UiPlugin.Loaded, {
        changes: SubscriptionRef.changes(loaded),
        openers: Stream.never,
      }),
    );
    const given = yield* runner(Stream.fromIterable(values)).pipe(
      Stream.take(values.length + later.length),
      Stream.tap(() =>
        Effect.suspend(() => {
          const next = later.shift();
          return next === undefined
            ? Effect.void
            : SubscriptionRef.set(loaded, { handlers: next, commands: [], sidebars: [], tabs: [] });
        }),
      ),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return { given, warnings };
  });

describe("a UI hook's runner", () => {
  it.effect(
    "runs the hook's handlers by stage, then by plugin name, each on the value the one before returned, and no handler of another hook",
    () =>
      Effect.gen(function* () {
        const { given, warnings } = yield* run(
          [["start"]],
          [
            appending("acme/b", "final", "b-final"),
            appending("acme/c", "init", "c-init"),
            appending("acme/b", "filter", "b-filter"),
            appending("acme/a", "filter", "a-filter"),
            appending("acme/a", "extend", "a-extend"),
            appending("acme/z", "init", "other", ListUi.hooks.other),
            appending("acme/a", "init", "a-init"),
          ],
        );
        expect(given).toStrictEqual([
          ["start", "a-init", "c-init", "a-extend", "a-filter", "b-filter", "b-final"],
        ]);
        expect(warnings).toStrictEqual([]);
      }),
  );

  it.effect(
    "skips a handler that throws, returns a value the schema rejects or breaks the hook's check, gives the next one the value before it, and warns once for each, naming the plugin and why",
    () =>
      Effect.gen(function* () {
        const handlers = [
          appending("acme/a", "init", "a"),
          placed(
            "acme/b",
            items.on("extend", () => {
              throw new Error("the disk is full");
            }),
          ),
          { plugin: "acme/c", hook: items.name, stage: "extend" as const, run: () => 7 },
          appending("acme/d", "extend", "forbidden"),
          appending("acme/e", "filter", "e"),
        ];
        const { given, warnings } = yield* run([[], ["more"]], handlers);
        expect(given).toStrictEqual([
          ["a", "e"],
          ["more", "a", "e"],
        ]);
        expect(warnings).toStrictEqual([
          "the acme/list/items handler of acme/b failed; the hook goes on without it: it threw Error: the disk is full",
          expect.stringMatching(
            /^the acme\/list\/items handler of acme\/c failed; the hook goes on without it: it returned a value that does not match the hook's value schema: /u,
          ),
          "the acme/list/items handler of acme/d failed; the hook goes on without it: it added forbidden, which acme/d may not",
        ]);
      }),
  );

  it.effect(
    "gives each handler its own copy of the value, so a change in place stays when the handler returns it, leaves no trace when the handler is skipped and never reaches the caller's value",
    () =>
      Effect.gen(function* () {
        const pushing = placed(
          "acme/b",
          items.on("filter", (value) => {
            (value as Array<string>).push("pushed");
            return value;
          }),
        );
        const pushingThenThrowing = placed(
          "acme/c",
          items.on("filter", (value) => {
            (value as Array<string>).push("thrown");
            throw new Error("the disk is full");
          }),
        );
        const start = ["start"];
        const { given, warnings } = yield* run(
          [start],
          [
            appending("acme/a", "filter", "a"),
            pushing,
            pushingThenThrowing,
            appending("acme/d", "filter", "d"),
          ],
          [pushing],
          [],
        );
        expect(given).toStrictEqual([
          ["start", "a", "pushed", "d"],
          ["start", "pushed"],
          ["start"],
        ]);
        expect(warnings).toStrictEqual([
          "the acme/list/items handler of acme/c failed; the hook goes on without it: it threw Error: the disk is full",
        ]);
        start.push("later");
        expect(start).toStrictEqual(["start", "later"]);
      }),
  );

  it.effect("runs the hook again with the handlers of the plugins loaded after a change", () =>
    Effect.gen(function* () {
      const { given } = yield* run(
        [["start"]],
        [appending("acme/a", "extend", "a")],
        [appending("acme/b", "extend", "b")],
        [],
      );
      expect(given).toStrictEqual([["start", "a"], ["start", "b"], ["start"]]);
    }),
  );
});
