import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import * as Core from "@pico/core";
import { Actions, type HandlerOptions, Plugin, PluginId } from "@pico/plugin-api";
import { Echo, echo, handlers, recording } from "../test/plugins.ts";
import { loadDefect, probe } from "../test/probe.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});

type Log = Ref.Ref<ReadonlyArray<string>>;

const tagged =
  (
    api: typeof A | typeof B | typeof C,
    tags: ReadonlyArray<readonly [tag: string, options?: HandlerOptions]>,
    requires: ReadonlyArray<typeof A | typeof B | typeof C> = [],
  ) =>
  (log: Log) =>
    handlers(
      api,
      tags.map(([tag, options]) => ({
        handler: recording(log, tag),
        ...(options === undefined ? {} : { options }),
      })),
      requires,
    );

const orderOf = (plugins: ReadonlyArray<(log: Log) => ReturnType<typeof handlers>>) =>
  Effect.gen(function* () {
    const log = yield* Ref.make<ReadonlyArray<string>>([]);
    yield* Actions.call(Echo.actions.echo, { text: "Hi" }).pipe(
      Effect.provide(
        probe({ plugins: [echo, ...plugins.map((plugin) => plugin(log))], requires: [Echo] }),
      ),
    );
    return yield* Ref.get(log);
  });

const at = (id: string) => [PluginId.make(id)];

describe("action.call handler order", () => {
  it.effect(
    "is by plugin id, whatever the setup order, and by registration within one plugin",
    () =>
      Effect.gen(function* () {
        expect(
          yield* orderOf([
            tagged(B, [["b1"], ["b2"]]),
            tagged(A, [["a1"]], [C]),
            tagged(C, [["c1"]]),
          ]),
        ).toStrictEqual(["a1", "b1", "b2", "c1"]);
      }),
  );

  it.effect(
    "puts a handler after the plugins its after names and before those its before names",
    () =>
      Effect.gen(function* () {
        expect(
          yield* orderOf([
            tagged(A, [["a", { after: at("test/c") }]]),
            tagged(B, [["b"]]),
            tagged(C, [["c"]]),
          ]),
        ).toStrictEqual(["b", "c", "a"]);
        expect(
          yield* orderOf([
            tagged(A, [["a"]]),
            tagged(B, [["b"]]),
            tagged(C, [["c", { before: at("test/b") }]]),
          ]),
        ).toStrictEqual(["a", "c", "b"]);
      }),
  );

  it.effect(
    'runs before: "*" handlers first and after: "*" handlers last, each group by plugin id',
    () =>
      Effect.gen(function* () {
        expect(
          yield* orderOf([
            tagged(A, [
              ["a-last", { after: "*" }],
              ["a-first", { before: "*" }],
            ]),
            tagged(B, [["b-last", { after: "*" }], ["b"]]),
            tagged(C, [["c-first", { before: "*" }], ["c"]]),
          ]),
        ).toStrictEqual(["a-first", "c-first", "b", "c", "a-last", "b-last"]);
      }),
  );

  it.effect("ignores before and after for plugins with no handler or not loaded", () =>
    Effect.gen(function* () {
      expect(
        yield* orderOf([
          tagged(A, [["a", { after: at("test/missing") }]]),
          tagged(B, [["b", { before: at("test/echo") }]]),
        ]),
      ).toStrictEqual(["a", "b"]);
    }),
  );
});

describe("a hook order conflict among plugins that do not yield", () => {
  const defect = (plugins: ReadonlyArray<(log: Log) => ReturnType<typeof handlers>>) =>
    Effect.flatMap(Ref.make<ReadonlyArray<string>>([]), (log) =>
      loadDefect({ plugins: plugins.map((plugin) => plugin(log)) }),
    );

  it.effect("ends the load with a defect when before and after form a cycle", () =>
    Effect.gen(function* () {
      expect(
        yield* defect([
          tagged(A, [["a", { after: at("test/b") }]]),
          tagged(B, [["b", { after: at("test/a") }]]),
        ]),
      ).toBe("died: the action.call handlers of test/a, test/b order each other in a cycle");
    }),
  );

  it.effect(
    "ends the load with a defect when a handler names its own plugin against its registration order",
    () =>
      Effect.gen(function* () {
        expect(yield* defect([tagged(A, [["a1"], ["a2", { before: at("test/a") }]])])).toBe(
          "died: the action.call handlers of test/a order each other in a cycle",
        );
      }),
  );

  it.effect(
    "ends the load with a defect when a handler names a plugin in a group its own group contradicts",
    () =>
      Effect.gen(function* () {
        const contradicted = (plugins: string) =>
          `died: the action.call handlers of ${plugins} ask for an order their groups ("*") contradict`;
        expect(
          yield* defect([
            tagged(A, [["a", { after: "*", before: at("test/b") }]]),
            tagged(B, [["b"]]),
          ]),
        ).toBe(contradicted("test/a, test/b"));
        expect(
          yield* defect([
            tagged(A, [["a"]]),
            tagged(B, [["b", { before: "*", after: at("test/a") }]]),
          ]),
        ).toBe(contradicted("test/a, test/b"));
        expect(yield* defect([tagged(A, [["a", { before: "*", after: "*" }]])])).toBe(
          contradicted("test/a"),
        );
      }),
  );
});

describe("a hook order conflict with a plugin that yields in it", () => {
  type Tagged = (log: Log) => ReturnType<typeof handlers>;
  const booted = (plugins: ReadonlyArray<Tagged>, yielding: ReadonlyArray<Tagged>) =>
    Effect.gen(function* () {
      const log = yield* Ref.make<ReadonlyArray<string>>([]);
      return yield* Effect.gen(function* () {
        yield* Actions.call(Echo.actions.echo, { text: "Hi" });
        const statuses = Object.fromEntries(yield* Core.PluginStatuses);
        return {
          ran: yield* Ref.get(log),
          off: Object.fromEntries(
            Object.entries(statuses).flatMap(([id, status]) =>
              status._tag === "Off" ? [[id, status.reason]] : [],
            ),
          ),
        };
      }).pipe(
        Effect.provide(
          probe({
            plugins: [echo, ...plugins.map((plugin) => plugin(log))],
            yielding: yielding.map((plugin) => plugin(log)),
            requires: [Echo],
          }),
        ),
      );
    });
  const hookOrder = (conflict: string, plugins: ReadonlyArray<string>) => ({
    _tag: "HookOrder",
    hook: "action.call",
    conflict,
    plugins,
  });

  it.effect(
    "turns off after its setup a plugin that yields, naming the others, and keeps on one that does not, whose handlers alone decide calls",
    () =>
      Effect.gen(function* () {
        expect(
          yield* booted(
            [tagged(A, [["a", { before: "*" }]])],
            [tagged(B, [["b", { before: at("test/a") }]])],
          ),
        ).toStrictEqual({ ran: ["a"], off: { "test/b": hookOrder("wildcard", ["test/a"]) } });
      }),
  );

  it.effect(
    "turns off every plugin that yields in a cycle, and one whose own handlers conflict naming no other plugin",
    () =>
      Effect.gen(function* () {
        expect(
          yield* booted(
            [tagged(C, [["c"]])],
            [
              tagged(A, [["a", { after: at("test/b") }]]),
              tagged(B, [["b", { after: at("test/a") }]]),
            ],
          ),
        ).toStrictEqual({
          ran: ["c"],
          off: {
            "test/a": hookOrder("cycle", ["test/b"]),
            "test/b": hookOrder("cycle", ["test/a"]),
          },
        });
        expect(
          yield* booted([tagged(C, [["c"]])], [tagged(A, [["a", { before: "*", after: "*" }]])]),
        ).toStrictEqual({ ran: ["c"], off: { "test/a": hookOrder("wildcard", []) } });
      }),
  );
});
