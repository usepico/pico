import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Actions } from "@usepico/kernel-api";
import { LayoutApi } from "@usepico/layout/api";
import { UiApi } from "@usepico/ui/api";
import { defaults, merge, type Node, type ViewOp } from "@usepico/ui-api";
import { deviceSha256, deviceSource, type OpensGate, withLayout } from "../test/layout.ts";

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

type Opens = ReadonlyArray<{ readonly id: string; readonly call: unknown }>;

const opensOf = (op: ViewOp | undefined): Opens => {
  const props = op?._tag === "Put" ? propsOfRow(op.row.node) : undefined;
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

describe("pico/layout/root and pico/ui/open", () => {
  it.effect(
    "puts the root row again for each open an agent asks for while it streams, with every open since the subscription began, oldest first, in the props, to every subscriber",
    () =>
      withLayout(
        ["alpha"],
        Effect.gen(function* () {
          const first = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const second = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const views = [view("alpha", "Alpha")];
          expect(yield* Actions.call(UiApi.actions.open, { call: page(1) })).toStrictEqual({
            reached: 2,
          });
          yield* Actions.call(UiApi.actions.open, { call: page(2) });
          const ops = yield* Stream.runCollect(Stream.take(first, 3));
          const [, , two] = ops;
          const [one, other] = opensOf(two);
          expect(ops).toStrictEqual([
            snapshot(defaults, views),
            { _tag: "Put", row: rootRow(defaults, { views, opens: [one] }) },
            { _tag: "Put", row: rootRow(defaults, { views, opens: [one, other] }) },
          ]);
          expect(opensOf(two).map((open) => open.call)).toStrictEqual([page(1), page(2)]);
          expect(one?.id).not.toBe(other?.id);
          const [, again] = yield* Stream.runCollect(Stream.take(second, 2));
          expect(opensOf(again)).toStrictEqual([one]);
        }),
      ),
  );

  it.effect("keeps only the 16 most recent opens in the props", () =>
    withLayout(
      ["alpha"],
      Effect.gen(function* () {
        const ops = yield* Actions.subscribe(LayoutApi.actions.root, {});
        const read = yield* Effect.forkChild(Stream.runCollect(Stream.take(ops, 21)));
        for (let n = 1; n <= 20; n += 1) yield* Actions.call(UiApi.actions.open, { call: page(n) });
        const last = (yield* Fiber.join(read)).at(-1);
        expect(opensOf(last).map((open) => open.call)).toStrictEqual(
          Array.from({ length: 16 }, (_, at) => page(at + 5)),
        );
      }),
    ),
  );

  it.effect(
    "keeps streaming and subscribes to pico/ui/opens again a second after each time pico/ui ends it for falling behind, also when the next subscriptions are denied",
    () => {
      const gate: OpensGate = { shut: false, subscriptions: 0 };
      return withLayout(
        ["alpha"],
        Effect.gen(function* () {
          const ops = yield* Actions.subscribe(LayoutApi.actions.root, {});
          const pullUntil = pulling(yield* Stream.toPull(ops));
          // Each round sends opens while nothing reads the root, until pico/ui ends pico/layout's
          // subscription to pico/ui/opens, then reads until the open of page n arrives. In the
          // second round the subscriptions after that are denied for 3 seconds.
          for (const [n, denied] of [
            [99, false],
            [98, true],
          ] as const) {
            for (let k = 1; k <= 40; k += 1)
              yield* Actions.call(UiApi.actions.open, { call: page(1000 * n + k) });
            const reader = yield* Effect.forkChild(pullUntil(endsWith(n)));
            if (denied) {
              gate.shut = true;
              const before = gate.subscriptions;
              for (let tick = 0; tick < 3; tick += 1) yield* aSecond;
              expect(gate.subscriptions - before).toBeGreaterThan(1);
              expect(reader.pollUnsafe()).toBeUndefined();
              gate.shut = false;
            }
            const answer = yield* Effect.repeat(openAfterASecond(page(n)), {
              until: ({ reached }) => reached > 0,
              times: 10,
            });
            expect(answer).toStrictEqual({ reached: 1 });
            expect(opensOf(yield* Fiber.join(reader)).at(-1)?.call).toStrictEqual(page(n));
          }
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
