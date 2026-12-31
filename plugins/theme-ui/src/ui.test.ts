import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { Daemon, Theme, type UiHook } from "@usepico/ui/client";
import { themeKey } from "./api.ts";
import { themes } from "@usepico/theme-ui/themes";
import themeUi from "./ui.ts";

const listsFor = (names: ReadonlyArray<string>) =>
  Stream.runCollect(
    Stream.provideService(
      themeUi.hooks as Stream.Stream<ReadonlyArray<UiHook.Handler>, never, Daemon>,
      Daemon,
      Daemon.of({
        call: (() => Effect.die("no call")) as never,
        subscribe: (() =>
          Stream.fromIterable(names.map((name) => ({ [themeKey]: name })))) as never,
      }),
    ),
  );

const backgroundOf = (handlers: ReadonlyArray<UiHook.Handler>) => {
  const [handler] = handlers;
  expect(handler).toStrictEqual(expect.objectContaining({ hook: Theme.name, stage: "init" }));
  if (handler === undefined) throw new Error("no handler");
  return (handler.run(Theme.defaults) as typeof Theme.defaults)["background"];
};

it.effect(
  "gives one list of handlers at stage init for each name the setting takes, and none when a save leaves the name as it is",
  () =>
    Effect.gen(function* () {
      const lists = yield* listsFor(["Default", "Default", "Solarized", "Solarized", "Dracula"]);
      expect(lists.map(backgroundOf)).toStrictEqual([
        themes["Default"]["background"],
        themes["Solarized"]["background"],
        themes["Dracula"]["background"],
      ]);
    }),
);

it.effect("keeps the tokens a theme does not name, such as radius and the fonts", () =>
  Effect.gen(function* () {
    const [list] = yield* listsFor(["Catppuccin"]);
    const tokens = list?.[0]?.run(Theme.defaults) as typeof Theme.defaults;
    expect(tokens["radius"]).toStrictEqual(Theme.defaults["radius"]);
    expect(tokens["font-sans"]).toStrictEqual(Theme.defaults["font-sans"]);
    expect(tokens["primary"]).toStrictEqual(themes["Catppuccin"]["primary"]);
  }),
);
