import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { defaults, merge, type Node, resolveColor, type ViewOp } from "@usepico/ui-api";
import { deviceSha256, deviceSource, withUi } from "../test/ui.ts";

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
                          fetch: { action: "pico/ui/device", input: { sha256: deviceSha256 } },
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
    "keeps a plugin's own token defaults, lets a theme plugin's filter override a base token, and leaves the other scheme alone",
    () =>
      withUi(
        ["solar", "tokens"],
        Effect.map(root, (first) => {
          const theme = themeOf(first).p;
          expect(theme.dark?.colors?.card).toBe("#073642");
          expect(theme.dark?.colors?.["acme/tokens.highlight"]).toBe("$card");
          expect(theme.light?.colors?.card).toBe(defaults.light.colors.card);
          expect(theme.light?.colors?.["acme/tokens.highlight"]).toBeUndefined();
          expect(resolveColor(merge(defaults, theme), "dark", "$acme/tokens.highlight")).toBe(
            "#073642",
          );
        }),
      ),
  );

  it.effect(
    "skips a views handler and a theme handler that fail, and keeps what the other plugins add",
    () =>
      withUi(
        ["alpha", "beta", "broken-views", "broken-theme", "tokens"],
        Effect.map(root, (first) => {
          expect(propsOf(first)).toStrictEqual({
            views: [view("alpha", "Alpha"), view("beta", "Beta")],
          });
          expect(themeOf(first).p.dark?.colors?.["acme/tokens.highlight"]).toBe("$card");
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
