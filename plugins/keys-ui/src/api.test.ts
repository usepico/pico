import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { type UiHook, UiPlugin } from "@usepico/ui/client";
import { baseBindings, KeysUi } from "./api.ts";

const bindings = KeysUi.hooks.bindings;

// The bindings the hook gives once the handlers of plugins have run, and each warning.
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
      }),
    };
    const run = yield* bindings.runner.pipe(Effect.provideService(UiPlugin.Loaded, loaded));
    const [value = []] = yield* run(Stream.succeed(baseBindings)).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return { value, warnings };
  });

const plugin = (name: string, ...handlers: ReadonlyArray<UiHook.Handler>) => ({
  api: { name },
  hooks: handlers,
});

const base = [
  { key: "Mod+W", command: "pico/ui/close-tab" },
  { key: "Mod+Shift+W", command: "pico/ui/close-window" },
  { key: "Mod+T", command: "pico/ui/open-tab" },
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((n) => ({
    key: `Mod+${n}`,
    command: `pico/ui/go-to-tab-${n}`,
  })),
  { key: "Mod+Shift+T", command: "pico/ui/reopen-closed" },
  { key: "Mod+B", command: "pico/ui/toggle-sidebar" },
  { key: "Mod+/", command: "pico/keys-ui/show" },
];

describe("pico/keys-ui/bindings", () => {
  it.effect(
    "starts with the keys that pico/keys-ui itself binds, which hold in every sidebar",
    () =>
      Effect.gen(function* () {
        const { value } = yield* resolve();
        expect(value).toStrictEqual(base);
      }),
  );

  it.effect("keeps what a handler at the first stage of a plugin that sorts before it adds", () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* resolve(
        plugin(
          "acme/a",
          bindings.on("init", (all) => [...all, { key: "Mod+K", command: "acme/a/open" }]),
        ),
      );
      expect(value.map(({ key }) => key)).toStrictEqual([...base.map(({ key }) => key), "Mod+K"]);
      expect(warnings).toStrictEqual([]);
    }),
  );

  it.effect(
    "lets a plugin bind a key for one sidebar, the same key in two sidebars, and move a key at the final stage",
    () =>
      Effect.gen(function* () {
        const { value, warnings } = yield* resolve(
          plugin(
            "acme/a",
            bindings.on("extend", (all) => [
              ...all,
              { key: "Mod+N", command: "acme/a/new", sidebar: "acme/a/list" },
              { key: "Mod+N", command: "acme/b/new", sidebar: "acme/b/list" },
            ]),
          ),
          plugin(
            "acme/user",
            bindings.on("final", (all) =>
              all.map((each) =>
                each.command === "acme/a/new" ? { ...each, key: "Mod+Shift+n" } : each,
              ),
            ),
          ),
        );
        expect(value.map(({ key, command }) => `${key} ${command}`)).toStrictEqual([
          ...base.map(({ key, command }) => `${key} ${command}`),
          "Mod+Shift+n acme/a/new",
          "Mod+N acme/b/new",
        ]);
        expect(warnings).toStrictEqual([]);
      }),
  );

  it.effect(
    "skips a handler that binds a taken key again, with a warning that names its plugin and the key, and keeps the rest",
    () =>
      Effect.gen(function* () {
        const { value, warnings } = yield* resolve(
          plugin(
            "acme/rude",
            bindings.on("extend", (all) => [...all, { key: "mod+b", command: "acme/rude/b" }]),
          ),
          plugin(
            "acme/fine",
            bindings.on("extend", (all) => [...all, { key: "Alt+B", command: "acme/fine/b" }]),
          ),
        );
        expect(value.map(({ command }) => command)).toStrictEqual([
          ...base.map(({ command }) => command),
          "acme/fine/b",
        ]);
        expect(warnings).toStrictEqual([expect.stringContaining("acme/rude")]);
        expect(warnings[0]).toContain("mod+b");
      }),
  );

  it.effect(
    "counts a key bound for every sidebar as taken in each sidebar, and in the other order too",
    () =>
      Effect.gen(function* () {
        const { value, warnings } = yield* resolve(
          plugin(
            "acme/a",
            bindings.on("extend", (all) => [
              ...all,
              { key: "Mod+N", command: "acme/a/new", sidebar: "acme/a/list" },
            ]),
          ),
          plugin(
            "acme/b",
            bindings.on("filter", (all) => [...all, { key: "Mod+N", command: "acme/b/new" }]),
          ),
        );
        expect(value.map(({ command }) => command)).not.toContain("acme/b/new");
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toContain("Mod+N");
      }),
  );

  it.effect("skips a handler that returns a malformed key", () =>
    Effect.gen(function* () {
      const { value, warnings } = yield* resolve(
        plugin(
          "acme/a",
          bindings.on("extend", (all) => [...all, { key: "Ctrl+N", command: "acme/a/new" }]),
        ),
      );
      expect(value).toStrictEqual(base);
      expect(warnings).toStrictEqual([expect.stringContaining("acme/a")]);
    }),
  );
});
