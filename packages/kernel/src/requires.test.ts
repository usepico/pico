import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { KernelApi, Plugin, PluginName } from "@pico/kernel-api";
import { bootDefect, booted, off, on, statusesIn, statusesOf } from "../test/boot.ts";
import { entry, type Lines, requiring, traced } from "../test/plugins.ts";

const A = Plugin.api("test/a", {});
const B = Plugin.api("test/b", {});
const C = Plugin.api("test/c", {});
const D = Plugin.api("test/d", {});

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
  it.effect("ends the boot with a defect before any setup when no plugin in it yields", () =>
    Effect.gen(function* () {
      const lines: Lines = [];
      const { a, b, c } = plugins(lines);
      expect(
        yield* Effect.all([
          bootDefect([entry(requiring(a, b)), entry(requiring(b, a))]),
          bootDefect([
            entry(requiring(a, b)),
            entry(requiring(b, c)),
            entry(requiring(c, b), { yields: false }),
          ]),
          bootDefect([entry(requiring(a, a))]),
        ]),
      ).toStrictEqual([
        "died: requires form a cycle: test/a requires test/b requires test/a",
        "died: requires form a cycle: test/b requires test/c requires test/b",
        "died: requires form a cycle: test/a requires test/a",
      ]);
      expect(lines).toStrictEqual([]);
    }),
  );

  it.effect(
    "turns off before any setup each plugin in it that yields, naming the plugins it requires around the cycle, and keeps on the others until a plugin they require is off",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const { a, b, c, d } = plugins(lines);
        expect(
          yield* statusesOf([
            entry(requiring(a, b), { yields: true }),
            entry(requiring(b, c)),
            entry(requiring(c, a), { yields: true }),
            entry(requiring(d, d), { yields: true }),
          ]),
        ).toStrictEqual([
          [A.name, off({ _tag: "RequiresCycle", plugins: names("test/b", "test/c") })],
          [B.name, off({ _tag: "Requires", plugins: names("test/c") })],
          [C.name, off({ _tag: "RequiresCycle", plugins: names("test/a", "test/b") })],
          [D.name, off({ _tag: "RequiresCycle", plugins: [] })],
        ]);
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
    "turns off every plugin that shares its name with another, whether or not it yields, and a plugin named pico/kernel, then the plugins that require them",
    () =>
      Effect.gen(function* () {
        const lines: Lines = [];
        const { a, b, c, d } = plugins(lines);
        const impostor = { ...d, api: { ...d.api, name: KernelApi.name } };
        const statuses = yield* Effect.scoped(
          Effect.map(
            booted([
              entry(a, { yields: true }),
              entry(requiring(b, a)),
              entry(a),
              entry(impostor, { yields: true }),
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
