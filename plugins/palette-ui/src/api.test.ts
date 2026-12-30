import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { warningsInto } from "@usepico/kernel/testing";
import { type UiHook, UiPlugin } from "@usepico/ui/client";
import { baseNewTab, baseSources, PaletteUi } from "./api.ts";
import paletteUi from "./ui.ts";

const sources = PaletteUi.hooks.sources;
const newTab = PaletteUi.hooks["new-tab"];

const resolveIn = (
  hook: typeof sources,
  base: typeof baseSources,
  ...plugins: ReadonlyArray<{ api: { name: string }; hooks: ReadonlyArray<UiHook.Handler> }>
) =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const loaded = {
      changes: Stream.succeed<UiPlugin.Contributions>({
        handlers: plugins.flatMap(({ api, hooks }) =>
          hooks.map((handler) => ({ ...handler, plugin: api.name })),
        ),
        commands: [],
        sidebars: [],
        tabs: [],
      }),
    };
    const run = yield* hook.runner.pipe(Effect.provideService(UiPlugin.Loaded, loaded));
    const [value = []] = yield* run(Stream.succeed(base)).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return { value: value.map(({ type }) => type), warnings };
  });

const resolve = (
  ...plugins: ReadonlyArray<{ api: { name: string }; hooks: ReadonlyArray<UiHook.Handler> }>
) => resolveIn(sources, baseSources, ...plugins);

const resolveNewTab = (
  ...plugins: ReadonlyArray<{ api: { name: string }; hooks: ReadonlyArray<UiHook.Handler> }>
) => resolveIn(newTab, baseNewTab, ...plugins);

const plugin = (name: string, ...handlers: ReadonlyArray<UiHook.Handler>) => ({
  api: { name },
  hooks: handlers,
});

const own = (type: string, title = "Notes") => ({ type: ActionName.make(type), title });

describe("pico/palette-ui/sources", () => {
  it.effect("starts with the groups Commands and Pages", () =>
    Effect.gen(function* () {
      expect((yield* resolve()).value).toStrictEqual([
        "pico/palette-ui/commands",
        "pico/palette-ui/pages",
      ]);
    }),
  );

  it.effect("lets a plugin put its own group first and drop the others", () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* resolve(
        plugin(
          "acme/notes",
          sources.on("extend", (all) => [own("acme/notes/notes"), ...all]),
          sources.on("filter", (all) => all.filter(({ type }) => type !== "pico/palette-ui/pages")),
        ),
      );
      expect(value).toStrictEqual(["acme/notes/notes", "pico/palette-ui/commands"]);
      expect(warnings).toStrictEqual([]);
    }),
  );

  it.effect(
    "skips a handler that adds a type of another plugin, or one twice, and warns naming the plugin",
    () =>
      Effect.gen(function* () {
        const { value, warnings } = yield* resolve(
          plugin(
            "acme/other",
            sources.on("extend", (all) => [...all, own("acme/notes/notes")]),
          ),
          plugin(
            "acme/twice",
            sources.on("extend", (all) => [...all, own("acme/twice/a"), own("acme/twice/a")]),
          ),
        );
        expect(value).toStrictEqual(["pico/palette-ui/commands", "pico/palette-ui/pages"]);
        expect(warnings.map((line) => line.replace(/\s+/gu, " "))).toStrictEqual([
          expect.stringContaining("acme/other"),
          expect.stringContaining("acme/twice"),
        ]);
      }),
  );
});

describe("pico/palette-ui/new-tab", () => {
  const own = (type: string, title = "Notes") => ({ type: ActionName.make(type), title });
  const prepend = (type: string) =>
    newTab.on("extend", (all) => [{ type: ActionName.make(type), title: type }, ...all]);

  it.effect("starts with the groups New session and Pages", () =>
    Effect.gen(function* () {
      expect((yield* resolveNewTab()).value).toStrictEqual([
        "pico/palette-ui/openers",
        "pico/palette-ui/pages",
      ]);
    }),
  );

  it.effect(
    "puts New session first after plugins that put their groups first, and leaves the stage final to a plugin that wants another order",
    () =>
      Effect.gen(function* () {
        const groups = [
          plugin("pico/automation-ui", prepend("pico/automation-ui/automations")),
          plugin("pico/workspaces-ui", prepend("pico/workspaces-ui/workspaces")),
          plugin("pico/palette-ui", ...paletteUi.hooks),
        ];
        expect((yield* resolveNewTab(...groups)).value).toStrictEqual([
          "pico/palette-ui/openers",
          "pico/workspaces-ui/workspaces",
          "pico/automation-ui/automations",
          "pico/palette-ui/pages",
        ]);
        const last = plugin(
          "acme/last",
          newTab.on("final", (all) => [...all.slice(1), ...all.slice(0, 1)]),
        );
        expect((yield* resolveNewTab(...groups, last)).value.at(-1)).toBe(
          "pico/palette-ui/openers",
        );
      }),
  );

  it.effect("keeps a group of a plugin that dropped New session, and lists none by itself", () =>
    Effect.gen(function* () {
      const dropper = plugin(
        "acme/notes",
        newTab.on("extend", (all) => [
          own("acme/notes/notes"),
          ...all.filter(({ type }) => type !== "pico/palette-ui/openers"),
        ]),
      );
      expect(
        (yield* resolveNewTab(dropper, plugin("pico/palette-ui", ...paletteUi.hooks))).value,
      ).toStrictEqual(["acme/notes/notes", "pico/palette-ui/pages"]);
    }),
  );

  it.effect("skips a handler that adds a type of another plugin, as the sources hook does", () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* resolveNewTab(
        plugin(
          "acme/other",
          newTab.on("extend", (all) => [...all, own("acme/notes/notes")]),
        ),
      );
      expect(value).toStrictEqual(["pico/palette-ui/openers", "pico/palette-ui/pages"]);
      expect(warnings).toStrictEqual([expect.stringContaining("acme/other")]);
    }),
  );

  it.effect("lists a group of a plugin in one hook and not in the other", () =>
    Effect.gen(function* () {
      const notes = plugin("acme/notes", prepend("acme/notes/notes"));
      expect((yield* resolveNewTab(notes)).value).toStrictEqual([
        "acme/notes/notes",
        "pico/palette-ui/openers",
        "pico/palette-ui/pages",
      ]);
      expect((yield* resolve(notes)).value).toStrictEqual([
        "pico/palette-ui/commands",
        "pico/palette-ui/pages",
      ]);
    }),
  );
});

describe("the plugin's ui module", () => {
  it("binds Mod+K to the command that opens the box, which is not offered as a row of itself", () => {
    const keys = paletteUi.hooks
      .filter(({ hook }) => hook === "pico/keys-ui/bindings")
      .flatMap(({ run }) => run([]) as ReadonlyArray<unknown>);
    expect(keys).toStrictEqual([{ key: "Mod+K", command: "pico/palette-ui/open" }]);
    expect(paletteUi.commands.map(({ id, label }) => [id, label])).toStrictEqual([
      ["pico/palette-ui/open", "Search"],
    ]);
  });

  it("names the box as what answers the + of a Panel and Mod+T", () => {
    const named = paletteUi.hooks
      .filter(({ hook }) => hook === "pico/ui/new-tab")
      .map(({ run }) => run(null));
    expect(named).toStrictEqual(["pico/palette-ui/box"]);
  });
});
