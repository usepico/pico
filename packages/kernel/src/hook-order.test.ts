import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  Action,
  Hook,
  Hooks,
  Kernel,
  KernelApi,
  type Outcome,
  Plugin,
  type Stage,
} from "@usepico/kernel-api";
import { DriverApi, drive, forkOnStart } from "../test/drive.ts";
import { type Definition, entry } from "../test/plugins.ts";

const ListApi = Plugin.api("acme/list", {
  actions: {
    run: Action.command({
      description: "Run the letters hook with no letters, and return what it returns.",
      output: Schema.Array(Schema.String),
    }),
  },
  hooks: {
    letters: Hook.define({
      description: "Runs with a list of letters; a handler appends its own.",
      value: Schema.Array(Schema.String),
      onFailure: "skip",
    }),
  },
});

const list = Plugin.define(ListApi, {
  setup: () => Effect.succeed({ run: { run: () => Hooks.run(ListApi.hooks.letters, []) } }),
});

const appending = (stage: Stage, ...letters: ReadonlyArray<string>) =>
  Effect.forEach(
    letters,
    (letter) =>
      Hooks.on(ListApi.hooks.letters, (value) => Effect.succeed([...value, letter]), { stage }),
    { discard: true },
  );

const A = Plugin.api("acme/a", {});
const B = Plugin.api("acme/b", {});
const C = Plugin.api("acme/c", {});
const D = Plugin.api("acme/d", {});
const E = Plugin.api("acme/e", {});

const lettersOf = (plugins: ReadonlyArray<Definition>) =>
  Effect.gen(function* () {
    const done = yield* Deferred.make<Outcome>();
    const driver = Plugin.define(DriverApi, {
      requires: [KernelApi, ListApi],
      setup: forkOnStart(
        Effect.flatMap(Kernel.call(ListApi.actions.run.name, {}), (outcome) =>
          Deferred.succeed(done, outcome),
        ),
      ),
    });
    return yield* drive([entry(list), ...plugins.map((each) => entry(each)), entry(driver)], done);
  });

describe("the order of a hook's handlers", () => {
  it.effect(
    "is init, extend, filter, final, and by plugin name inside a stage, whatever order the plugins boot in",
    () =>
      Effect.gen(function* () {
        // acme/b requires acme/d, so acme/d sets up and registers its handler first.
        const plugins = [
          Plugin.define(D, { setup: () => appending("extend", "d") }),
          Plugin.define(A, { setup: () => appending("filter", "a") }),
          Plugin.define(C, { setup: () => appending("init", "c") }),
          Plugin.define(B, { requires: [D], setup: () => appending("extend", "b") }),
          Plugin.define(E, { setup: () => appending("final", "e") }),
        ];
        const expected = { _tag: "Success", output: ["c", "b", "d", "a", "e"] };
        expect(yield* lettersOf(plugins)).toStrictEqual(expected);
        expect(yield* lettersOf(plugins.toReversed())).toStrictEqual(expected);
      }),
  );

  it.effect("keeps the order one plugin registered its handlers in, inside a stage", () =>
    Effect.gen(function* () {
      expect(
        yield* lettersOf([Plugin.define(A, { setup: () => appending("extend", "1", "2") })]),
      ).toStrictEqual({
        _tag: "Success",
        output: ["1", "2"],
      });
      expect(
        yield* lettersOf([Plugin.define(A, { setup: () => appending("extend", "2", "1") })]),
      ).toStrictEqual({
        _tag: "Success",
        output: ["2", "1"],
      });
    }),
  );

  it.effect("runs one plugin's handlers by stage, whatever order it registered them in", () =>
    Effect.gen(function* () {
      const reversed = Effect.forEach(
        ["final", "filter", "extend", "init"] as const,
        (stage) => appending(stage, stage),
        { discard: true },
      );
      expect(yield* lettersOf([Plugin.define(A, { setup: () => reversed })])).toStrictEqual({
        _tag: "Success",
        output: ["init", "extend", "filter", "final"],
      });
    }),
  );
});
