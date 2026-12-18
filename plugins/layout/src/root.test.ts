import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { LayoutApi } from "@usepico/layout/api";
import { UiApi } from "@usepico/ui/api";
import { defaults, merge, type Node, type ViewOp } from "@usepico/ui-api";
import { deviceSha256, deviceSource, withLayout } from "../test/layout.ts";

const view = (name: string, title: string) => ({
  title,
  call: { action: `acme/${name}/view`, input: {} },
});

const root = Effect.gen(function* () {
  const ops = yield* Actions.subscribe(LayoutApi.actions.root, {});
  const [first] = yield* Stream.runCollect(Stream.take(ops, 1));
  return first;
});

const themeOf = (op: ViewOp | undefined): Extract<Node, { readonly t: "Theme" }> => {
  const node = op?._tag === "Snapshot" ? op.rows[0]?.node : undefined;
  if (typeof node !== "object" || node.t !== "Theme")
    throw new Error("pico/layout/root sent no Theme node in its Snapshot's first row");
  return node;
};

const propsOfRow = (node: Node) => {
  const device = typeof node === "object" && node.t === "Theme" ? node.c?.[0] : undefined;
  if (typeof device !== "object" || device.t !== "Device")
    throw new Error("the root row holds no Device node in a Theme node");
  return device.p.props;
};

const propsOf = (op: ViewOp | undefined) => {
  const device = themeOf(op).c?.[0];
  if (typeof device !== "object" || device.t !== "Device")
    throw new Error("the Theme node's child is no Device node");
  return device.p.props;
};

const rootRow = (theme: unknown, props: unknown) => ({
  key: "root",
  order: expect.any(String),
  node: {
    t: "Theme",
    p: theme,
    c: [
      {
        t: "Device",
        p: {
          module: {
            sha256: deviceSha256,
            fetch: { action: "pico/layout/device", input: { sha256: deviceSha256 } },
          },
          export: "Tabs",
          props,
          opens: true,
        },
      },
    ],
  },
});

const snapshot = (theme: unknown, views: unknown) => ({
  _tag: "Snapshot",
  rows: [rootRow(theme, { views })],
});

describe("pico/layout/root", () => {
  it.effect(
    "sends one Snapshot, a Theme of the default theme around pico/layout's Tabs on no views that takes opens, and nothing after it",
    () =>
      withLayout(
        [],
        Effect.gen(function* () {
          const ops = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const [first] = yield* Stream.runCollect(Stream.take(ops, 1));
          expect(first).toStrictEqual(snapshot(defaults, []));
          const next = yield* Effect.forkChild(Stream.runHead(ops));
          yield* TestClock.adjust("2 seconds");
          expect(next.pollUnsafe()).toBeUndefined();
          yield* Fiber.interrupt(next);
        }),
      ),
  );

  it.effect(
    "wraps the views pico/ui/list answers, in their order, in a Theme of the table pico/ui/theme answers",
    () =>
      withLayout(
        ["solar", "beta", "alpha"],
        Effect.map(root, (first) =>
          expect(first).toStrictEqual(
            snapshot(merge(defaults, { dark: { colors: { card: "#073642" } } }), [
              view("alpha", "Alpha"),
              view("beta", "Beta"),
            ]),
          ),
        ),
      ),
  );

  it.effect("asks pico/ui for the views and the theme again for each subscriber", () =>
    withLayout(
      ["shifting"],
      Effect.gen(function* () {
        const first = yield* root;
        const second = yield* root;
        expect(themeOf(first).p.dark?.colors?.card).toBe("#000001");
        expect(propsOf(first)).toStrictEqual({ views: [view("shifting", "View 1")] });
        expect(themeOf(second).p.dark?.colors?.card).toBe("#000002");
        expect(propsOf(second)).toStrictEqual({ views: [view("shifting", "View 2")] });
      }),
    ),
  );
});

describe("pico/layout/root and pico/ui/open", () => {
  it.effect(
    "puts the root row again for each open an agent asks for while it streams, with the open's id and call in the props, to every subscriber",
    () =>
      withLayout(
        ["alpha"],
        Effect.gen(function* () {
          const first = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const second = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const call = (page: number) => ({ action: "acme/alpha/view", input: { page } });
          const views = [view("alpha", "Alpha")];
          expect(yield* Actions.call(UiApi.actions.open, { call: call(1) })).toStrictEqual({
            reached: 2,
          });
          yield* Actions.call(UiApi.actions.open, { call: call(2) });
          const ops = yield* Stream.runCollect(Stream.take(first, 3));
          const [, one, two] = ops;
          const id = (op: ViewOp | undefined) => {
            const props = op?._tag === "Put" ? propsOfRow(op.row.node) : undefined;
            return typeof props === "object" && props !== null && "open" in props
              ? (props.open as { readonly id: string }).id
              : undefined;
          };
          expect(ops).toStrictEqual([
            snapshot(defaults, views),
            {
              _tag: "Put",
              row: rootRow(defaults, { views, open: { id: id(one), call: call(1) } }),
            },
            {
              _tag: "Put",
              row: rootRow(defaults, { views, open: { id: id(two), call: call(2) } }),
            },
          ]);
          expect(id(one)).not.toBe(id(two));
          const [, again] = yield* Stream.runCollect(Stream.take(second, 2));
          expect(again).toStrictEqual(one);
        }),
      ),
  );
});

describe("pico/layout/device", () => {
  it.effect("answers pico/layout's device code for its sha256, and fails for another sha256", () =>
    withLayout(
      [],
      Effect.gen(function* () {
        expect(yield* Actions.call(LayoutApi.actions.device, { sha256: deviceSha256 })).toBe(
          deviceSource,
        );
        const failed = yield* Effect.flip(
          Actions.call(LayoutApi.actions.device, { sha256: "0".repeat(64) }),
        );
        expect(failed.reason._tag).toBe("Failed");
        expect(failed.message).toContain("0".repeat(64));
      }),
    ),
  );
});
