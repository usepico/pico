import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Ref from "effect/Ref";
import { Actions, type HandlerOptions, Plugin, PluginId } from "@pico/plugin-api";
import { Echo, echo, handlers, recording } from "../test/plugins.ts";
import { loadFailure, probe } from "../test/probe.ts";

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

describe("a load fails with HookOrder", () => {
  const failure = (plugins: ReadonlyArray<(log: Log) => ReturnType<typeof handlers>>) =>
    Effect.flatMap(Ref.make<ReadonlyArray<string>>([]), (log) =>
      loadFailure({ plugins: plugins.map((plugin) => plugin(log)) }),
    );

  it.effect("when before and after form a cycle", () =>
    Effect.gen(function* () {
      expect(
        yield* failure([
          tagged(A, [["a", { after: at("test/b") }]]),
          tagged(B, [["b", { after: at("test/a") }]]),
        ]),
      ).toStrictEqual({
        _tag: "HookOrder",
        hook: "action.call",
        conflict: "cycle",
        plugins: ["test/a", "test/b"],
      });
    }),
  );

  it.effect("when a handler names its own plugin against its registration order", () =>
    Effect.gen(function* () {
      expect(yield* failure([tagged(A, [["a1"], ["a2", { before: at("test/a") }]])])).toStrictEqual(
        { _tag: "HookOrder", hook: "action.call", conflict: "cycle", plugins: ["test/a"] },
      );
    }),
  );

  it.effect("when a handler names a plugin in a group its own group contradicts", () =>
    Effect.gen(function* () {
      expect(
        yield* failure([
          tagged(A, [["a", { after: "*", before: at("test/b") }]]),
          tagged(B, [["b"]]),
        ]),
      ).toStrictEqual({
        _tag: "HookOrder",
        hook: "action.call",
        conflict: "group",
        plugins: ["test/a", "test/b"],
      });
      expect(
        yield* failure([
          tagged(A, [["a"]]),
          tagged(B, [["b", { before: "*", after: at("test/a") }]]),
        ]),
      ).toStrictEqual({
        _tag: "HookOrder",
        hook: "action.call",
        conflict: "group",
        plugins: ["test/a", "test/b"],
      });
      expect(yield* failure([tagged(A, [["a", { before: "*", after: "*" }]])])).toStrictEqual({
        _tag: "HookOrder",
        hook: "action.call",
        conflict: "group",
        plugins: ["test/a"],
      });
    }),
  );
});
