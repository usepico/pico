import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as HtmlPlay from "effect/ui/html/testing/HtmlPlay";
import * as Subscription from "effect/ui/Subscription";
import * as Locator from "effect/ui/testing/Locator";
import * as TestHost from "effect/ui/testing/TestHost";
import * as UiSchema from "effect/ui/UiSchema";

const log: Array<string> = [];
const gates = new Map<number, Deferred.Deferred<void, string>>();

const gateOf = (id: number) => {
  const gate = gates.get(id) ?? Deferred.makeUnsafe<void, string>();
  gates.set(id, gate);
  return gate;
};

// A Subscription whose finalizer waits for its gate: it keeps its Fiber running while it stops.
const held = (id: number) =>
  Subscription.make("held", id, (id) =>
    Stream.fromEffect(
      Effect.sync(() => log.push(`${id} started`)).pipe(
        Effect.andThen(Effect.never as Effect.Effect<never>),
      ),
    ).pipe(
      Stream.ensuring(
        Effect.suspend(() => Deferred.await(gateOf(id))).pipe(
          Effect.orDie,
          Effect.onExit(() => Effect.sync(() => log.push(`${id} ended`))),
        ),
      ),
    ),
  );

const Leaf = Html.component({
  name: "Leaf",
  props: Schema.Struct({ id: Schema.Finite }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  subscriptions: ($) => [held($.props.id)],
  view: (h) => h.p.children(`leaf ${h.props.id}`),
});

const Middle = Html.component({
  name: "Middle",
  props: Schema.Struct({ id: Schema.Finite }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.div.children(Leaf(h, { props: { id: h.props.id } })),
});

const Work = Command.make("Work", { args: {} }, () =>
  Effect.never.pipe(Effect.onInterrupt(() => Effect.sync(() => log.push("command stopped")))),
);

const Parent = Html.component({
  name: "Parent",
  props: Schema.Struct({ ids: Schema.Array(Schema.Finite) }),
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: ($) => $.set({}).run(Work.make({}).pipe(Command.asNoop)),
  update: ($) => $.model,
  view: (h) => h.div.children(h.props.ids.map((id) => Middle(h, { key: `${id}`, props: { id } }))),
});

const Message = UiSchema.TaggedEnum({
  Show: { ids: Schema.Array(Schema.Finite) },
  Closed: {},
});

const Window = Html.component({
  name: "Window",
  model: Schema.Struct({ open: Schema.Boolean, ids: Schema.Array(Schema.Finite) }),
  message: Message,
}).make({
  init: () => ({ open: true, ids: [] }),
  update: ($, message) =>
    Message.match(message, {
      Show: ({ ids }) => $.evolve({ ids }),
      Closed: () => $.evolve({ open: false }),
    }),
  view: (h, model) =>
    h.div.children(
      h.button.on("click", Message.Closed()).children("close"),
      model.open ? Parent(h, { props: { ids: model.ids } }) : null,
    ),
});

// Every Fiber asks `pollUnsafe` whether it still runs, from `heldBy` and from the compaction of what a
// closing Instance holds, so the polls of a close measure that work.
const fiberClass = Object.getPrototypeOf(Effect.runFork(Effect.void)) as {
  pollUnsafe: () => unknown;
};

const polling = <A, E, R>(work: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const poll = fiberClass.pollUnsafe;
    const polls = { count: 0 };
    fiberClass.pollUnsafe = function (this: unknown) {
      polls.count++;
      return poll.call(this);
    };
    yield* work.pipe(Effect.ensuring(Effect.sync(() => (fiberClass.pollUnsafe = poll))));
    return polls.count;
  });

const start = HtmlPlay.make(Window, {});
type Play = Effect.Success<typeof start>;

const mounted = <A, E>(body: (play: Play) => Effect.Effect<A, E, TestHost.TestHost>) =>
  Effect.gen(function* () {
    log.length = 0;
    gates.clear();
    const play = yield* start;
    return yield* body(play);
  }).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        for (const gate of gates.values()) Deferred.doneUnsafe(gate, Effect.void);
      }),
    ),
    Effect.scoped,
    Effect.provide(TestHost.layer()),
  );

const ends: ReadonlyArray<
  readonly [string, (gate: Deferred.Deferred<void, string>) => Effect.Effect<boolean>]
> = [
  ["finishes", (gate) => Deferred.succeed(gate, undefined)],
  ["fails", (gate) => Deferred.fail(gate, "stopping failed")],
  ["is interrupted", (gate) => Deferred.interrupt(gate)],
];

describe("closing a component that has a running Command", () => {
  for (const [how, end] of ends) {
    it.effect(
      `stops the Command only after a Subscription two levels down, still stopping, ${how}`,
      () =>
        mounted((play) =>
          Effect.gen(function* () {
            play.root.send(Message.Show({ ids: [1] }));
            yield* TestHost.settle;
            yield* play.click(Locator.text("close"));

            expect(log).toEqual(["1 started"]);

            yield* end(gateOf(1));
            yield* TestHost.settle;

            expect(log).toEqual(["1 started", "1 ended", "command stopped"]);
          }),
        ),
    );
  }

  it.effect(
    "waits for a Subscription that stops early after many others have stopped and ended",
    () =>
      mounted((play) =>
        Effect.gen(function* () {
          play.root.send(Message.Show({ ids: [0] }));
          yield* TestHost.settle;
          play.root.send(Message.Show({ ids: [] }));
          yield* TestHost.settle;
          for (let id = 1; id <= 200; id++) {
            play.root.send(Message.Show({ ids: [id] }));
            yield* TestHost.settle;
            play.root.send(Message.Show({ ids: [] }));
            yield* TestHost.settle;
            yield* Deferred.succeed(gateOf(id), undefined);
          }
          yield* play.click(Locator.text("close"));

          expect(log).not.toContain("command stopped");

          yield* Deferred.succeed(gateOf(0), undefined);
          yield* TestHost.settle;

          expect(log.at(-2)).toBe("0 ended");
          expect(log.at(-1)).toBe("command stopped");
        }),
      ),
    { timeout: 60_000 },
  );
});

describe("closing many components under one parent", () => {
  const pollsToClose = (count: number) =>
    mounted((play) =>
      Effect.gen(function* () {
        play.root.send(Message.Show({ ids: Array.from({ length: count }, (_, id) => id) }));
        yield* TestHost.settle;
        return yield* polling(play.click(Locator.text("close")));
      }),
    );

  it.effect(
    "polls each Fiber a number of times that does not grow with the Fibers already held",
    () =>
      Effect.gen(function* () {
        const small = yield* pollsToClose(200);
        const large = yield* pollsToClose(400);

        expect(large).toBeLessThanOrEqual(20 * 400);
        expect(large).toBeLessThan(2.5 * small);
      }),
    { timeout: 60_000 },
  );
});

describe("a parent that outlives the components that open and close under it", () => {
  it.effect(
    "keeps no more than a fixed number of Fibers that have ended",
    () =>
      mounted((play) =>
        Effect.gen(function* () {
          for (let id = 1; id <= 200; id++) {
            play.root.send(Message.Show({ ids: [id] }));
            yield* TestHost.settle;
            play.root.send(Message.Show({ ids: [] }));
            yield* TestHost.settle;
            yield* Deferred.succeed(gateOf(id), undefined);
            yield* TestHost.settle;
          }
          const polls = yield* polling(play.click(Locator.text("close")));

          expect(polls).toBeLessThanOrEqual(64);
        }),
      ),
    { timeout: 60_000 },
  );
});
