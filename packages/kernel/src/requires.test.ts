import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { KernelApi, Plugin, PluginName } from "@usepico/kernel-api";
import { booted, off, on, statusesIn, statusesOf } from "../test/boot.ts";
import { entry, type Lines, requiring, traced } from "../test/plugins.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});
const E = Plugin.api("test/e", {});
const F = Plugin.api("test/f", {});
const G = Plugin.api("test/g", {});
const H = Plugin.api("test/h", {});

const plugins = (lines: Lines) => ({
  a: Plugin.define(A, { setup: traced(lines, A.name) }),
  b: Plugin.define(B, { setup: traced(lines, B.name) }),
  c: Plugin.define(C, { setup: traced(lines, C.name) }),
  d: Plugin.define(D, { setup: traced(lines, D.name) }),
});

const names = (
  first: string,
  ...rest: ReadonlyArray<string>
): readonly [PluginName, ...PluginName[]] => [
  PluginName.make(first),
  ...rest.map((name) => PluginName.make(name)),
];

describe("setup order", () => {
  it.effect(
    "sets plugins up one at a time, each after the plugins it requires and otherwise by name, and closes them in reverse",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const { a, b, c } = plugins(lines);
        yield* Effect.scoped(
          Effect.andThen(
            booted([entry(c), entry(requiring(a, c)), entry(b)], lines),
            Effect.sync(() => lines.push("booted")),
          ),
        );
        expect(lines).toStrictEqual([
          "step SetUp test/b",
          "setup test/b",
          "step SetUp test/c",
          "setup test/c",
          "step SetUp test/a",
          "setup test/a",
          "step Started",
          "booted",
          "close test/a",
          "close test/c",
          "close test/b",
        ]);
      }),
  );
});

describe("a cycle in requires", () => {
  it.effect(
    "turns off before any setup every plugin on it, then the plugins that require them, and boots the rest",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const { a, b, c, d } = plugins(lines);
        const e = Plugin.define(E, {
          setup: traced(lines, E.name, { started: { stage: "extend" } }),
        });
        expect(
          yield* statusesOf([
            entry(requiring(a, b)),
            entry(requiring(b, a)),
            entry(requiring(c, a)),
            entry(requiring(d, d)),
            entry(e),
          ]),
        ).toStrictEqual([
          [A.name, off({ _tag: "RequiresCycle", plugins: names("test/b") })],
          [B.name, off({ _tag: "RequiresCycle", plugins: names("test/a") })],
          [C.name, off({ _tag: "Requires", plugins: names("test/a") })],
          [D.name, off({ _tag: "RequiresCycle", plugins: [] })],
          [E.name, on],
        ]);
        expect(lines).toStrictEqual(["setup test/e", "started test/e", "close test/e"]);
      }),
  );

  it.effect(
    "turns off every plugin of cycles that share a plugin, each naming a cycle through it, whatever order they were handed in",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const { a, b, c, d } = plugins(lines);
        const handed = [
          entry(requiring(a, b)),
          entry(requiring(b, a, c)),
          entry(requiring(c, b)),
          entry(d),
        ];
        const expected = [
          [A.name, off({ _tag: "RequiresCycle", plugins: names("test/b") })],
          [B.name, off({ _tag: "RequiresCycle", plugins: names("test/a") })],
          [C.name, off({ _tag: "RequiresCycle", plugins: names("test/b") })],
          [D.name, on],
        ];
        expect(yield* statusesOf(handed)).toStrictEqual(expected);
        expect(yield* statusesOf(handed.toReversed())).toStrictEqual(expected.toReversed());
        expect(lines).toStrictEqual([
          "setup test/d",
          "close test/d",
          "setup test/d",
          "close test/d",
        ]);
      }),
  );

  it.effect("turns off a plugin that leads into a cycle with Requires, not RequiresCycle", () =>
    Effect.gen(function* () {
      const lines: Lines = [];
      const { a, b, c } = plugins(lines);
      expect(
        yield* statusesOf([entry(requiring(a, b)), entry(requiring(b, c)), entry(requiring(c, b))]),
      ).toStrictEqual([
        [A.name, off({ _tag: "Requires", plugins: names("test/b") })],
        [B.name, off({ _tag: "RequiresCycle", plugins: names("test/c") })],
        [C.name, off({ _tag: "RequiresCycle", plugins: names("test/b") })],
      ]);
      expect(lines).toStrictEqual([]);
    }),
  );

  it.effect(
    "names the shortest cycle through each plugin, the first by plugin name among the shortest, whatever order requires lists them in",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const { a, b, c, d } = plugins(lines);
        const f = Plugin.define(F, { setup: traced(lines, F.name) });
        const g = Plugin.define(G, { setup: traced(lines, G.name) });
        const h = Plugin.define(H, { setup: traced(lines, H.name) });
        const handed = [
          entry(requiring(a, c, b)),
          entry(requiring(b, a)),
          entry(requiring(c, d, a)),
          entry(requiring(d, c)),
          entry(requiring(f, g, h)),
          entry(requiring(g, h)),
          entry(requiring(h, f)),
        ];
        const expected = [
          [A.name, off({ _tag: "RequiresCycle", plugins: names("test/b") })],
          [B.name, off({ _tag: "RequiresCycle", plugins: names("test/a") })],
          [C.name, off({ _tag: "RequiresCycle", plugins: names("test/a") })],
          [D.name, off({ _tag: "RequiresCycle", plugins: names("test/c") })],
          [F.name, off({ _tag: "RequiresCycle", plugins: names("test/h") })],
          [G.name, off({ _tag: "RequiresCycle", plugins: names("test/h", "test/f") })],
          [H.name, off({ _tag: "RequiresCycle", plugins: names("test/f") })],
        ];
        expect(yield* statusesOf(handed)).toStrictEqual(expected);
        expect(yield* statusesOf(handed.toReversed())).toStrictEqual(expected.toReversed());
        expect(lines).toStrictEqual([]);
      }),
  );
});

describe("requires", () => {
  it.effect(
    "turns off a plugin that requires one that is off or was not handed in, and every plugin that requires it, without setting them up",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const { a, b, c, d } = plugins(lines);
        const missing = Plugin.api("test/missing", {});
        expect(
          yield* statusesOf([
            entry(requiring(a, b)),
            entry(requiring(b, missing, c)),
            entry(c),
            entry(requiring(d, KernelApi, c)),
          ]),
        ).toStrictEqual([
          [A.name, off({ _tag: "Requires", plugins: names("test/b") })],
          [B.name, off({ _tag: "Requires", plugins: names("test/missing") })],
          [C.name, on],
          [D.name, on],
        ]);
        expect(lines).toStrictEqual([
          "setup test/c",
          "setup test/d",
          "close test/d",
          "close test/c",
        ]);
      }),
  );
});

describe("plugin names", () => {
  it.effect(
    "turns off every plugin that shares its name with another, and a plugin named pico/kernel, then the plugins that require them",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const { a, b, c, d } = plugins(lines);
        const impostor = { ...d, api: { ...d.api, name: KernelApi.name } };
        const statuses = yield* Effect.scoped(
          Effect.map(
            booted([
              entry(a),
              entry(requiring(b, a)),
              entry(a),
              entry(impostor),
              entry(requiring(c, KernelApi)),
              entry(d),
            ]),
            statusesIn,
          ),
        );
        expect(statuses).toStrictEqual([
          [A.name, off({ _tag: "DuplicateName", name: A.name })],
          [B.name, off({ _tag: "Requires", plugins: names("test/a") })],
          [A.name, off({ _tag: "DuplicateName", name: A.name })],
          [KernelApi.name, off({ _tag: "DuplicateName", name: KernelApi.name })],
          [C.name, on],
          [D.name, on],
        ]);
        expect(lines).toStrictEqual([
          "setup test/c",
          "setup test/d",
          "close test/d",
          "close test/c",
        ]);
      }),
  );
});
