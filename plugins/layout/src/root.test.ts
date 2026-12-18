import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { LayoutApi } from "@usepico/layout/api";
import { UiApi } from "@usepico/ui/api";
import { defaults, merge, type Node, resolveColor, type ViewOp } from "@usepico/ui-api";
import { deviceSha256, deviceSource, type OpensGate, withLayout } from "../test/layout.ts";

const tokens = {
  "pico/layout.drop": "$primary",
  "pico/layout.splitter": "$primary",
  "pico/layout.divider": "$border",
  "pico/layout.focus": "$ring",
} as const;
const theme = merge(defaults, { light: { colors: tokens }, dark: { colors: tokens } });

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
    "sends one Snapshot, a Theme of the default theme with pico/layout's own tokens around pico/layout's Tabs on no views that takes opens, and nothing after it",
    () =>
      withLayout(
        [],
        Effect.gen(function* () {
          const ops = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const [first] = yield* Stream.runCollect(Stream.take(ops, 1));
          expect(first).toStrictEqual(snapshot(theme, []));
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
            snapshot(merge(theme, { dark: { colors: { card: "#073642" } } }), [
              view("alpha", "Alpha"),
              view("beta", "Beta"),
            ]),
          ),
        ),
      ),
  );

  it.effect(
    "draws drops in the color a theme sets for pico/layout.drop, or else in the theme's primary",
    () =>
      Effect.gen(function* () {
        const dropIn = (fixture: "red-drop" | "teal-primary") =>
          withLayout(
            [fixture],
            Effect.map(root, (first) =>
              (["light", "dark"] as const).map((scheme) =>
                resolveColor(merge(defaults, themeOf(first).p), scheme, "$pico/layout.drop"),
              ),
            ),
          );
        expect(yield* dropIn("red-drop")).toStrictEqual(["#ff0000", "#ff0000"]);
        expect(yield* dropIn("teal-primary")).toStrictEqual(["#008080", "#008080"]);
      }),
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

type Opens = ReadonlyArray<{ readonly id: string; readonly call: unknown }>;

const opensOf = (op: ViewOp | undefined): Opens => {
  const props =
    op?._tag === "Put"
      ? propsOfRow(op.row.node)
      : op?._tag === "Snapshot" && op.rows[0] !== undefined
        ? propsOfRow(op.rows[0].node)
        : undefined;
  return typeof props === "object" && props !== null && "opens" in props
    ? (props.opens as Opens)
    : [];
};

const page = (n: number) => ({ action: "acme/alpha/view", input: { page: n } });

const endsWith = (n: number) => (op: ViewOp) => {
  const call = opensOf(op).at(-1)?.call;
  return JSON.stringify(call) === JSON.stringify(page(n));
};

const pulling =
  (pull: Effect.Effect<ReadonlyArray<ViewOp>, unknown>) =>
  (done: (op: ViewOp) => boolean): Effect.Effect<ViewOp, unknown> =>
    Effect.flatMap(pull, (chunk) => {
      const found = chunk.find(done);
      return found === undefined ? pulling(pull)(done) : Effect.succeed(found);
    });

// Lets the forked fibers run, then moves the test clock on a second.
const aSecond = Effect.andThen(
  TestClock.withLive(Effect.sleep("20 millis")),
  TestClock.adjust("1 second"),
);

const openAfterASecond = (call: ReturnType<typeof page>) =>
  Effect.andThen(aSecond, Actions.call(UiApi.actions.open, { call }));

const pages = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => page(from + at));

const openAll = (from: number, to: number) =>
  Effect.forEach(pages(from, to), (call) => Actions.call(UiApi.actions.open, { call }));

describe("pico/layout/root and pico/ui/open", () => {
  it.effect(
    "sends the root row again after the opens an agent asks for, each time listing in the props every open since the subscription began, oldest first, to every subscriber",
    () =>
      withLayout(
        ["alpha"],
        Effect.gen(function* () {
          const first = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const second = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const views = [view("alpha", "Alpha")];
          expect(yield* openAll(1, 2)).toStrictEqual([{ reached: 2 }, { reached: 2 }]);
          const pull = yield* Stream.toPull(first);
          const [head] = yield* pull;
          expect(head?._tag).toBe("Snapshot");
          const two = yield* pulling(pull)(endsWith(2));
          const [one, other] = opensOf(two);
          expect(two).toStrictEqual({
            _tag: "Put",
            row: rootRow(theme, { views, opens: [one, other] }),
          });
          expect(opensOf(two).map((open) => open.call)).toStrictEqual(pages(1, 2));
          expect(one?.id).not.toBe(other?.id);
          const again = yield* pulling(yield* Stream.toPull(second))(endsWith(2));
          expect(opensOf(again)).toStrictEqual([one, other]);
        }),
      ),
  );

  it.effect(
    "takes every open while its subscriber reads nothing, and lists the 64 most recent in the next row it reads",
    () =>
      withLayout(
        ["alpha"],
        Effect.gen(function* () {
          const pull = yield* Stream.toPull(yield* Actions.subscribe(LayoutApi.actions.root, {}));
          const [head] = yield* pull;
          expect(opensOf(head)).toStrictEqual([]);
          expect(yield* openAll(1, 40)).toStrictEqual(pages(1, 40).map(() => ({ reached: 1 })));
          const forty = yield* pulling(pull)(endsWith(40));
          expect(opensOf(forty).map((open) => open.call)).toStrictEqual(pages(1, 40));
          expect(new Set(opensOf(forty).map((open) => open.id)).size).toBe(40);
          expect(yield* openAll(41, 80)).toStrictEqual(pages(41, 80).map(() => ({ reached: 1 })));
          const eighty = yield* pulling(pull)(endsWith(80));
          expect(opensOf(eighty).map((open) => open.call)).toStrictEqual(pages(17, 80));
        }),
      ),
  );

  it.effect(
    "takes pico/ui/opens again at once each time pico/ui ends it in a burst of concurrent opens, lists every open that reached it in order, and shows the next open without waiting a second",
    () => {
      const gate: OpensGate = { shut: false, subscriptions: 0 };
      const burst = (from: number) =>
        Effect.gen(function* () {
          const answers = yield* Effect.forEach(
            pages(from, from + 79),
            (call) => Actions.call(UiApi.actions.open, { call }),
            { concurrency: "unbounded" },
          );
          const reached = pages(from, from + 79).filter((_, at) => (answers[at]?.reached ?? 0) > 0);
          expect(reached.length).toBeLessThan(80);
          const next = yield* Effect.repeat(
            Effect.andThen(
              TestClock.withLive(Effect.sleep("20 millis")),
              Actions.call(UiApi.actions.open, { call: page(from + 80) }),
            ),
            { until: ({ reached }) => reached > 0, times: 25 },
          );
          expect(next).toStrictEqual({ reached: 1 });
          return [...reached, page(from + 80)];
        });
      return withLayout(
        ["alpha"],
        Effect.gen(function* () {
          const pull = yield* Stream.toPull(yield* Actions.subscribe(LayoutApi.actions.root, {}));
          yield* pull;
          const first = yield* burst(1);
          const second = yield* burst(101);
          expect(gate.subscriptions).toBeGreaterThan(2);
          const last = yield* pulling(pull)(endsWith(181));
          expect(opensOf(last).map((open) => open.call)).toStrictEqual(
            [...first, ...second].slice(-64),
          );
        }),
        gate,
      );
    },
  );

  it.effect(
    "keeps streaming while each subscription to pico/ui/opens is denied, asks again at most once a second, and shows the opens after one goes through",
    () => {
      const gate: OpensGate = { shut: true, subscriptions: 0 };
      return withLayout(
        ["alpha"],
        Effect.gen(function* () {
          const ops = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const pull = yield* Stream.toPull(ops);
          const [first] = yield* pull;
          expect(first?._tag).toBe("Snapshot");
          const reader = yield* Effect.forkChild(pulling(pull)(endsWith(2)));
          for (let tick = 0; tick < 5; tick += 1) yield* aSecond;
          expect(gate.subscriptions).toBeGreaterThan(1);
          expect(gate.subscriptions).toBeLessThanOrEqual(6);
          expect(reader.pollUnsafe()).toBeUndefined();
          expect(yield* Actions.call(UiApi.actions.open, { call: page(1) })).toStrictEqual({
            reached: 0,
          });
          gate.shut = false;
          const answer = yield* Effect.repeat(openAfterASecond(page(2)), {
            until: ({ reached }) => reached > 0,
            times: 10,
          });
          expect(answer).toStrictEqual({ reached: 1 });
          expect(opensOf(yield* Fiber.join(reader)).map((open) => open.call)).toStrictEqual([
            page(2),
          ]);
        }),
        gate,
      );
    },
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
