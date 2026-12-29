import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { type UiHook, UiPlugin } from "@usepico/ui/client";
import * as Feature from "effect/ui/Feature";
import { baseBindings, type Binding, KeyHint, KeysNotice, KeysUi } from "./api.ts";
import { writtenKey } from "./keys.ts";

const bindings = KeysUi.hooks.bindings;

const text = (key: Binding["key"]) => (typeof key === "string" ? key : writtenKey(key));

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
        tabs: [],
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
  { key: "Ctrl+Tab", command: "pico/ui/next-recent-tab" },
  { key: "Ctrl+Shift+Tab", command: "pico/ui/previous-recent-tab" },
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
        expect(value.map(({ key, command }) => `${text(key)} ${command}`)).toStrictEqual([
          ...base.map(({ key, command }) => `${text(key)} ${command}`),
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
          bindings.on("extend", (all) => [...all, { key: "Mod+Enter", command: "acme/a/new" }]),
        ),
      );
      expect(value).toStrictEqual(base);
      expect(warnings).toStrictEqual([expect.stringContaining("acme/a")]);
    }),
  );

  it.effect.each([
    { key: "Tab", why: "Tab needs" },
    { key: "Shift+Tab", why: "Tab needs" },
    { key: "Ctrl+Mod+F", why: "write the key for each system" },
    { key: "Mod+Shift+1", why: "Shift goes with a letter" },
  ])("skips a handler that binds $key, and says why", ({ key, why }) =>
    Effect.gen(function* () {
      const { value, warnings } = yield* resolve(
        plugin(
          "acme/a",
          bindings.on("extend", (all) => [...all, { key, command: "acme/a/new" }]),
        ),
      );
      expect(value).toStrictEqual(base);
      expect(warnings).toStrictEqual([expect.stringContaining("acme/a")]);
      expect(warnings[0]).toContain(why);
    }),
  );

  it.effect(
    "skips Mod+Tab as a clash with Ctrl+Tab and names Windows and Linux, where Mod is Control, but not the Mac",
    () =>
      Effect.gen(function* () {
        const { value, warnings } = yield* resolve(
          plugin(
            "acme/a",
            bindings.on("extend", (all) => [...all, { key: "Mod+Tab", command: "acme/a/switch" }]),
          ),
        );
        expect(value).toStrictEqual(base);
        expect(warnings).toStrictEqual([expect.stringContaining("Windows and Linux")]);
        expect(warnings[0]).not.toContain("Mac");
      }),
  );

  it.effect(
    "takes Mod+Tab where it is another key than Ctrl+Tab on the one system that differs",
    () =>
      Effect.gen(function* () {
        const { value, warnings } = yield* resolve(
          plugin(
            "acme/a",
            bindings.on("extend", (all) => [
              ...all,
              { key: { mac: "Mod+Tab", windows: "F11", linux: "F11" }, command: "acme/a/switch" },
              { key: { mac: "Ctrl+Mod+F", windows: "F10", linux: "F10" }, command: "acme/a/full" },
            ]),
          ),
        );
        expect(value.map(({ command }) => command)).toStrictEqual([
          ...base.map(({ command }) => command),
          "acme/a/switch",
          "acme/a/full",
        ]);
        expect(warnings).toStrictEqual([]);
      }),
  );

  it.effect("names every system when a key clashes on all three", () =>
    Effect.gen(function* () {
      const { warnings } = yield* resolve(
        plugin(
          "acme/a",
          bindings.on("extend", (all) => [...all, { key: "ctrl+shift+tab", command: "acme/a/x" }]),
        ),
      );
      expect(warnings).toStrictEqual([expect.stringContaining("on every system")]);
    }),
  );
});

describe("the Features other plugins draw", () => {
  it("are named under pico/keys-ui", () => {
    expect([KeyHint[Feature.TypeId].name, KeysNotice[Feature.TypeId].name]).toStrictEqual([
      "pico/keys-ui/hint",
      "pico/keys-ui/notice",
    ]);
  });
});
