import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { untilSleeping } from "@usepico/kernel/testing";
import { Action, ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { declare, owner, run } from "../test/settings.ts";

const text = (key: string) => ({
  key,
  title: "T",
  description: "d",
  schema: Schema.String,
  default: "",
});

const Known = Plugin.api("acme/known", {
  actions: {
    has: Action.define({
      description: "Whether a name is known.",
      input: Schema.Struct({ name: Schema.String }),
      output: Schema.Null,
    }),
  },
});
const known = [
  "known",
  Plugin.define(Known, {
    setup: () =>
      Effect.succeed({
        has: {
          run: ({ name }: { readonly name: string }) =>
            name === "ada"
              ? Effect.succeed(null)
              : Effect.fail(ActionFailed.failed(`no one is called ${name}`)),
        },
      }),
  }),
] as const;

const asker = (() => {
  const api = Plugin.api("acme/ci", {});
  const who = text("acme/ci/who");
  return [
    "ci",
    Plugin.define(api, {
      requires: [SettingsApi, Known],
      setup: () =>
        Effect.gen(function* () {
          yield* Setting.define(who);
          yield* Setting.check(who, (name) =>
            Actions.call(Known.actions.has, { name }).pipe(
              Effect.as(null),
              Effect.catchTag("ActionFailed", (error) => Effect.succeed(error.message)),
            ),
          );
          return {};
        }),
    }),
  ] as const;
})();

const save = (set: Record<string, Schema.Json>) =>
  Actions.call(SettingsApi.actions.save, { set, reset: [] });
const list = Actions.call(SettingsApi.actions.list, {});

describe("the owner's check", () => {
  it.effect("may call a plugin its owner requires, and its message comes back in Refused", () =>
    Effect.scoped(
      run(
        [known, asker],
        Effect.gen(function* () {
          expect(yield* save({ "acme/ci/who": "bob" })).toStrictEqual({
            _tag: "Refused",
            problems: [{ key: "acme/ci/who", path: [], message: "no one is called bob" }],
          });
          expect(yield* save({ "acme/ci/who": "ada" })).toStrictEqual({ _tag: "Saved" });
        }),
      ),
    ),
  );

  it.effect("runs only for its own key, and only after the schema took the value", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const asked: Array<string> = [];
        const watched = owner(
          "acme/notes",
          declare(text("acme/notes/a"), (value) =>
            Effect.sync(() => (asked.push(`a:${value}`), null)),
          ),
          declare({ ...text("acme/notes/b"), schema: Schema.Int, default: 0 }, (value) =>
            Effect.sync(() => (asked.push(`b:${value}`), null)),
          ),
        );
        yield* run(
          [watched],
          Effect.gen(function* () {
            yield* save({ "acme/notes/a": "x", "acme/notes/b": "not a number" });
            expect(asked).toStrictEqual(["a:x"]);
            asked.length = 0;
            expect(yield* save({ "acme/notes/a": "y", "acme/notes/b": 5 })).toStrictEqual({
              _tag: "Saved",
            });
            expect(asked.toSorted()).toStrictEqual(["a:y", "b:5"]);
          }),
        );
      }),
    ),
  );

  it.effect("refuses only its key when it dies or never returns, and saves nothing", () =>
    Effect.scoped(
      run(
        [
          owner(
            "acme/bad",
            declare(text("acme/bad/dies"), () => Effect.die("boom")),
            declare(text("acme/bad/hangs"), () => Effect.never),
            declare(text("acme/bad/fine")),
          ),
        ],
        Effect.gen(function* () {
          const saving = yield* Effect.forkChild(
            save({ "acme/bad/dies": "a", "acme/bad/hangs": "b", "acme/bad/fine": "c" }),
          );
          yield* untilSleeping(5000);
          yield* TestClock.adjust("5 seconds");
          const message = "could not be checked, so it was not saved";
          expect(yield* Fiber.join(saving)).toStrictEqual({
            _tag: "Refused",
            problems: [
              { key: "acme/bad/dies", path: [], message },
              { key: "acme/bad/hangs", path: [], message },
            ],
          });
          expect((yield* list).map((row) => row.value)).toStrictEqual(["", "", ""]);
        }),
      ),
    ),
  );
});

describe("declarations", () => {
  const foreign = [
    "nosy",
    Plugin.define(Plugin.api("acme/nosy", {}), {
      requires: [SettingsApi],
      setup: () =>
        Effect.gen(function* () {
          yield* Setting.define(text("acme/nosy/mine"));
          yield* Setting.define(text("acme/other/theirs"));
          yield* Setting.define(text("acme/nosy/twice"));
          yield* Setting.define(text("acme/nosy/twice"));
          return {};
        }),
    }),
  ] as const;
  const dies = [
    "dies",
    Plugin.define(Plugin.api("acme/dies", {}), {
      requires: [SettingsApi],
      setup: () =>
        Hooks.on(SettingsApi.hooks.define, () => Effect.die("boom"), { stage: "extend" }),
    }),
  ] as const;
  const hangs = [
    "hangs",
    Plugin.define(Plugin.api("acme/hangs", {}), {
      requires: [SettingsApi],
      setup: () => Hooks.on(SettingsApi.hooks.define, () => Effect.never, { stage: "extend" }),
    }),
  ] as const;

  it.effect("leave out a key outside the plugin's name and one declared twice", () =>
    Effect.scoped(
      run(
        [foreign],
        Effect.gen(function* () {
          expect((yield* list).map((row) => row.key)).toStrictEqual(["acme/nosy/mine"]);
        }),
      ),
    ),
  );

  it.effect("cost only their own plugin's settings when a handler dies or never returns", () =>
    Effect.scoped(
      run(
        [dies, hangs, owner("acme/notes", declare(text("acme/notes/a")))],
        Effect.gen(function* () {
          const listing = yield* Effect.forkChild(list);
          yield* untilSleeping(10_000);
          yield* TestClock.adjust("10 seconds");
          expect((yield* Fiber.join(listing)).map((row) => row.key)).toStrictEqual([
            "acme/notes/a",
          ]);
        }),
      ),
    ),
  );

  const hangsFour = [
    "hangs",
    Plugin.define(Plugin.api("acme/hangs", {}), {
      requires: [SettingsApi],
      setup: () =>
        Effect.forEach(
          [1, 2, 3, 4],
          () => Hooks.on(SettingsApi.hooks.define, () => Effect.never, { stage: "extend" }),
          { discard: true },
        ),
    }),
  ] as const;

  it.effect("are cut off after 10 seconds for a plugin whose handlers all never return", () =>
    Effect.scoped(
      run(
        [hangsFour, owner("acme/notes", declare(text("acme/notes/a")))],
        Effect.gen(function* () {
          const listing = yield* Effect.forkChild(list);
          yield* untilSleeping(10_000);
          yield* TestClock.adjust("10 seconds");
          expect((yield* Fiber.join(listing)).map((row) => row.key)).toStrictEqual([
            "acme/notes/a",
          ]);
        }),
      ),
    ),
  );

  const hangingHandler = () =>
    Hooks.on(SettingsApi.hooks.define, () => Effect.never, { stage: "extend" });
  const hangsOne = [
    "one",
    Plugin.define(Plugin.api("acme/one", {}), { requires: [SettingsApi], setup: hangingHandler }),
  ] as const;
  const hangsTwo = [
    "two",
    Plugin.define(Plugin.api("acme/two", {}), { requires: [SettingsApi], setup: hangingHandler }),
  ] as const;
  const hangsThree = [
    "three",
    Plugin.define(Plugin.api("acme/three", {}), { requires: [SettingsApi], setup: hangingHandler }),
  ] as const;

  it.effect("are waited for at the same time when a save resets a key of each plugin", () =>
    Effect.scoped(
      run(
        [hangsOne, hangsTwo, hangsThree],
        Effect.gen(function* () {
          const saving = yield* Effect.forkChild(
            Actions.call(SettingsApi.actions.save, {
              set: {},
              reset: ["acme/one/a", "acme/two/a", "acme/three/a"],
            }),
          );
          yield* untilSleeping(10_000);
          yield* TestClock.adjust("10 seconds");
          expect(yield* Fiber.join(saving)).toMatchObject({
            _tag: "Refused",
            problems: [{ key: "acme/one/a" }, { key: "acme/two/a" }, { key: "acme/three/a" }],
          });
        }),
      ),
    ),
  );

  it.effect("do not hold up get of another plugin's key", () =>
    Effect.scoped(
      run(
        [hangs, owner("acme/notes", declare(text("acme/notes/a")))],
        Effect.gen(function* () {
          expect(yield* Actions.call(SettingsApi.actions.get, { key: "acme/notes/a" })).toBe("");
        }),
      ),
    ),
  );
});
