import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { defaults, merge, type Node, resolveColor, type ViewOp } from "@usepico/ui-api";
import { deviceSha256, deviceSource, withUi, withWarnings } from "../test/ui.ts";

const view = (name: string, title: string) => ({
  title,
  call: { action: `acme/${name}/view`, input: {} },
});

const root = Effect.gen(function* () {
  const ops = yield* Actions.subscribe(UiApi.actions.root, {});
  const [first] = yield* Stream.runCollect(Stream.take(ops, 1));
  return first;
});

const themeOf = (op: ViewOp | undefined): Extract<Node, { readonly t: "Theme" }> => {
  const node = op?._tag === "Snapshot" ? op.rows[0]?.node : undefined;
  if (typeof node !== "object" || node.t !== "Theme")
    throw new Error("pico/ui/root sent no Theme node in its Snapshot's first row");
  return node;
};

const propsOf = (op: ViewOp | undefined) => {
  const device = themeOf(op).c?.[0];
  if (typeof device !== "object" || device.t !== "Device")
    throw new Error("the Theme node's child is no Device node");
  return device.p.props;
};

describe("pico/ui/root", () => {
  it.effect(
    "sends one Snapshot, a Theme of the default theme around pico/ui's Tabs on no views, and nothing after it",
    () =>
      withUi(
        [],
        Effect.gen(function* () {
          const ops = yield* Actions.subscribe(UiApi.actions.root, {});
          const [first] = yield* Stream.runCollect(Stream.take(ops, 1));
          expect(first).toStrictEqual({
            _tag: "Snapshot",
            rows: [
              {
                key: "root",
                order: expect.any(String),
                node: {
                  t: "Theme",
                  p: defaults,
                  c: [
                    {
                      t: "Device",
                      p: {
                        module: {
                          sha256: deviceSha256,
                          fetch: {
                            action: "pico/ui/device",
                            input: { sha256: deviceSha256 },
                          },
                        },
                        export: "Tabs",
                        props: { views: [] },
                      },
                    },
                  ],
                },
              },
            ],
          });
          const next = yield* Effect.forkChild(Stream.runHead(ops));
          yield* TestClock.adjust("2 seconds");
          expect(next.pollUnsafe()).toBeUndefined();
          yield* Fiber.interrupt(next);
        }),
      ),
  );

  it.effect("lists the views every plugin adds, in plugin-name order", () =>
    withUi(
      ["beta", "alpha"],
      Effect.map(root, (first) =>
        expect(propsOf(first)).toStrictEqual({
          views: [view("alpha", "Alpha"), view("beta", "Beta")],
        }),
      ),
    ),
  );

  it.effect(
    "adds a plugin's token defaults to both schemes, and a theme plugin's layer sets a default token in the scheme it names",
    () =>
      withUi(
        ["solar", "tokens"],
        Effect.map(root, (first) => {
          const theme = themeOf(first).p;
          expect(theme.dark?.colors?.card).toBe("#073642");
          expect(theme.dark?.colors?.["acme/tokens.highlight"]).toBe("$card");
          expect(theme.light?.colors?.card).toBe(defaults.light.colors.card);
          expect(theme.light?.colors?.["acme/tokens.highlight"]).toBe("$card");
          expect(resolveColor(merge(defaults, theme), "dark", "$acme/tokens.highlight")).toBe(
            "#073642",
          );
        }),
      ),
  );

  it.effect(
    "lets a theme layer set a plugin's token, whether the theme plugin's name sorts before or after the token's plugin",
    () =>
      Effect.gen(function* () {
        for (const named of [
          ["aaa-theme", "tokens"],
          ["tokens", "zzz-theme"],
        ] as const) {
          const first = yield* withUi(named, root);
          expect(themeOf(first).p.dark?.colors?.["acme/tokens.highlight"]).toBe("#ff0000");
        }
      }),
  );

  it.effect("merges theme layers in plugin-name order, so the later layer's value wins", () =>
    Effect.gen(function* () {
      const solarFirst = yield* withUi(["solar", "zzz-theme"], root);
      expect(themeOf(solarFirst).p.dark?.colors?.card).toBe("#111111");
      const solarLast = yield* withUi(["aaa-theme", "solar"], root);
      expect(themeOf(solarLast).p.dark?.colors?.card).toBe("#073642");
    }),
  );

  it.effect(
    "keeps a default token and the first default a plugin token gets, whatever a later tokens entry says",
    () =>
      withUi(
        ["tokens", "usurper"],
        Effect.map(root, (first) => {
          const theme = themeOf(first).p;
          expect(theme.dark?.colors?.card).toBe(defaults.dark.colors.card);
          expect(theme.light?.colors?.card).toBe(defaults.light.colors.card);
          expect(theme.dark?.colors?.["acme/tokens.highlight"]).toBe("$card");
          expect(theme.light?.colors?.["acme/tokens.highlight"]).toBe("$card");
        }),
      ),
  );

  it.effect(
    "skips a views, tokens or themes handler that fails or returns a value the schema rejects, and keeps what the other plugins add",
    () =>
      withWarnings(
        withUi(
          ["alpha", "beta", "broken-views", "broken-theme", "rejected-theme", "solar", "tokens"],
          root,
        ),
      ).pipe(
        Effect.map(([first, warnings]) => {
          expect(propsOf(first)).toStrictEqual({
            views: [view("alpha", "Alpha"), view("beta", "Beta")],
          });
          const highlight = { colors: { "acme/tokens.highlight": "$card" } };
          expect(themeOf(first).p).toStrictEqual(
            merge(merge(defaults, { light: highlight, dark: highlight }), {
              dark: { colors: { card: "#073642" } },
            }),
          );
          const skipped = (hook: string, plugin: string) =>
            `the pico/ui/${hook} handler of ${plugin} failed; the hook goes on without it`;
          const rejected = expect.stringContaining("does not match the hook's value schema");
          expect(warnings).toStrictEqual([
            {
              message: skipped("views", "acme/broken-views"),
              cause: "the views of this plugin are unavailable",
            },
            {
              message: skipped("tokens", "acme/broken-theme"),
              cause: "the tokens of this plugin are unavailable",
            },
            {
              message: skipped("tokens", "acme/rejected-theme"),
              cause: rejected,
            },
            {
              message: skipped("themes", "acme/broken-theme"),
              cause: "the theme of this plugin is unavailable",
            },
            {
              message: skipped("themes", "acme/rejected-theme"),
              cause: rejected,
            },
          ]);
        }),
      ),
  );

  it.effect("runs the tokens and themes hooks again for each subscriber", () =>
    withUi(
      ["shifting-theme"],
      Effect.gen(function* () {
        const first = themeOf(yield* root).p;
        const second = themeOf(yield* root).p;
        expect(first.dark?.colors?.card).toBe("#000001");
        expect(first.dark?.colors?.["acme/shifting-theme.accent"]).toBe("#000001");
        expect(second.dark?.colors?.card).toBe("#000002");
        expect(second.dark?.colors?.["acme/shifting-theme.accent"]).toBe("#000002");
      }),
    ),
  );
});

describe("pico/ui/device", () => {
  it.effect("answers pico/ui's device code for its sha256, and fails for another sha256", () =>
    withUi(
      [],
      Effect.gen(function* () {
        expect(yield* Actions.call(UiApi.actions.device, { sha256: deviceSha256 })).toBe(
          deviceSource,
        );
        const failed = yield* Effect.flip(
          Actions.call(UiApi.actions.device, { sha256: "0".repeat(64) }),
        );
        expect(failed.reason._tag).toBe("Failed");
        expect(failed.message).toContain("0".repeat(64));
      }),
    ),
  );
});
