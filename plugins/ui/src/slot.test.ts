import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Kernel } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import type { ViewOp } from "@usepico/ui-api";
import { keys } from "../test/fixtures/plugin-many-fills/src/index.ts";
import { withUi, withWarnings } from "../test/ui.ts";

const first = (slot: string) =>
  Effect.gen(function* () {
    const ops = yield* Actions.subscribe(UiApi.actions.slot, { slot });
    const [op] = yield* Stream.runCollect(Stream.take(ops, 1));
    return op;
  });

const rowsOf = (op: ViewOp | undefined) => {
  if (op?._tag !== "Snapshot") throw new Error("pico/ui/slot sent no Snapshot first");
  return op.rows;
};

const subscribed = (action: string) => ({ t: "Subscribe", p: { action, input: {} } });

const stripEnd = {
  _tag: "Snapshot",
  rows: [
    { key: "alpha", order: "0", node: subscribed("acme/alpha/badge") },
    { key: "beta", order: "1", node: subscribed("acme/beta/badge") },
  ],
};

const status = {
  _tag: "Snapshot",
  rows: [{ key: "beta", order: "0", node: subscribed("acme/beta/status") }],
};

const both = Effect.all([first("pico/layout/strip-end"), first("pico/layout/status")]);

describe("pico/ui/slot", () => {
  it.effect("sends a Snapshot with no rows for a slot no plugin fills, and nothing after it", () =>
    withUi(
      [],
      Effect.gen(function* () {
        const ops = yield* Actions.subscribe(UiApi.actions.slot, {
          slot: "pico/layout/strip-end",
        });
        const [op] = yield* Stream.runCollect(Stream.take(ops, 1));
        expect(op).toStrictEqual({ _tag: "Snapshot", rows: [] });
        const next = yield* Effect.forkChild(Stream.runHead(ops));
        yield* TestClock.adjust("2 seconds");
        expect(next.pollUnsafe()).toBeUndefined();
        yield* Fiber.interrupt(next);
      }),
    ),
  );

  it.effect(
    "answers the fills of one slot in plugin-name order, each row a Subscribe node of the filler's call",
    () =>
      withUi(
        ["beta", "alpha"],
        Effect.map(both, (answered) => expect(answered).toStrictEqual([stripEnd, status])),
      ),
  );

  it.effect("gives rows whose Subscribe nodes subscribe to each filler's own view", () =>
    withUi(
      ["alpha", "beta"],
      Effect.gen(function* () {
        const drawn = yield* Effect.forEach(
          rowsOf(yield* first("pico/layout/strip-end")),
          ({ node }) =>
            Effect.gen(function* () {
              if (typeof node === "string" || node.t !== "Subscribe")
                throw new Error("pico/ui/slot sent a row of another node");
              const ops = yield* Kernel.subscribe(node.p.action, node.p.input);
              return yield* Stream.runHead(ops);
            }),
        );
        const text = (words: string) => ({
          _tag: "Snapshot",
          rows: [{ key: "text", order: "0", node: { t: "Text", c: [words] } }],
        });
        expect(drawn.map(Option.getOrUndefined)).toStrictEqual([text("A"), text("B")]);
      }),
    ),
  );

  it.effect(
    "skips a fills handler that fails or returns a value the schema rejects, and keeps the fills the other plugins add",
    () =>
      withWarnings(withUi(["alpha", "beta", "broken-fills", "rejected-fills"], both)).pipe(
        Effect.map(([answered, warnings]) => {
          expect(answered).toStrictEqual([stripEnd, status]);
          const rejected = {
            message:
              "the pico/ui/fills handler of acme/rejected-fills failed; the hook goes on without it",
            cause: expect.stringContaining("does not match the hook's value schema"),
          };
          expect(warnings).toStrictEqual([
            {
              message:
                "the pico/ui/fills handler of acme/broken-fills failed; the hook goes on without it",
              cause: "the fills of this plugin are unavailable",
            },
            rejected,
            rejected,
            rejected,
            {
              message:
                "the pico/ui/fills handler of acme/broken-fills failed; the hook goes on without it",
              cause: "the fills of this plugin are unavailable",
            },
            rejected,
            rejected,
            rejected,
          ]);
        }),
      ),
  );

  it.effect("keeps the first fill of a key in a slot and leaves out the later ones", () =>
    withUi(
      ["alpha", "duplicate-fills"],
      Effect.map(first("pico/layout/strip-end"), (answered) =>
        expect(answered).toStrictEqual({
          _tag: "Snapshot",
          rows: [{ key: "alpha", order: "0", node: subscribed("acme/alpha/badge") }],
        }),
      ),
    ),
  );

  it.effect("gives rows orders that sort in hook order, past ten fills", () =>
    withUi(
      ["many-fills"],
      Effect.map(first("acme/many-fills/list"), (answered) => {
        const rows = rowsOf(answered);
        expect(rows.map((row) => row.key)).toStrictEqual(keys);
        const sorted = rows.toSorted((a, b) =>
          a.order < b.order ? -1 : a.order > b.order ? 1 : 0,
        );
        expect(sorted.map((row) => row.key)).toStrictEqual(keys);
      }),
    ),
  );

  it.effect("passes each fill's call to its row's Subscribe node unchanged, input included", () =>
    withUi(
      ["many-fills"],
      Effect.map(first("acme/many-fills/list"), (answered) =>
        expect(rowsOf(answered).map((row) => row.node)).toStrictEqual(
          keys.map((key) => ({
            t: "Subscribe",
            p: { action: "acme/many-fills/item", input: { key } },
          })),
        ),
      ),
    ),
  );

  it.effect("runs the fills hook again for each subscription", () =>
    withUi(
      ["shifting-fills"],
      Effect.gen(function* () {
        expect(rowsOf(yield* first("pico/layout/strip-end")).map((row) => row.key)).toStrictEqual([
          "fill-1",
        ]);
        expect(rowsOf(yield* first("pico/layout/strip-end")).map((row) => row.key)).toStrictEqual([
          "fill-2",
        ]);
      }),
    ),
  );
});
