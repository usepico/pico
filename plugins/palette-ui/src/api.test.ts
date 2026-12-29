import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { warningsInto } from "@usepico/kernel/testing";
import { type UiHook, UiPlugin } from "@usepico/ui/client";
import { baseSources, PaletteUi } from "./api.ts";
import paletteUi from "./ui.ts";

const sources = PaletteUi.hooks.sources;

const resolve = (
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
    const run = yield* sources.runner.pipe(Effect.provideService(UiPlugin.Loaded, loaded));
    const [value = []] = yield* run(Stream.succeed(baseSources)).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return { value: value.map(({ type }) => type), warnings };
  });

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
});
