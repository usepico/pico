import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import {
  Action,
  Actions,
  Delegate,
  type HandlerServices,
  Plugin,
  Sessions,
} from "@pico/plugin-api";
import { input, sessionId } from "../test/fixtures.ts";
import { call, reply } from "../test/scripted.ts";
import { shutdown } from "../test/shutdown.ts";

const pagesOf = (
  handler: Effect.Effect<void, never, HandlerServices>,
  encoding: Effect.Effect<void>,
) => {
  const Note = Schema.String.pipe(
    Schema.decodeTo(
      Schema.String,
      SchemaTransformation.transformEffect({
        decode: (note) => Effect.succeed(note),
        encode: (note) => Effect.as(encoding, note),
      }),
    ),
  );
  const Pages = Plugin.api("test/pages", {
    actions: {
      print: Action.command({
        description: "Print a test page and say how it went.",
        expose: "eager",
        output: Schema.Struct({ note: Note }),
      }),
    },
  });
  const pages = Plugin.define(Pages, {
    setup: () => Effect.succeed({ print: { run: () => Effect.as(handler, { note: "printed" }) } }),
  });
  return { Pages, pages };
};

const Relay = Plugin.api("test/relay", {
  actions: {
    run: Action.command({
      description: "Print test pages by name, each from a fiber of its own.",
      expose: "eager",
      delegates: true,
      output: Schema.Struct({}),
    }),
    pass: Action.command({
      description: "Print a test page from a fiber of its own.",
      expose: "eager",
      output: Schema.Struct({}),
    }),
    close: Action.command({
      description: "Close the core layer.",
      expose: "eager",
      output: Schema.Struct({}),
    }),
  },
});

const settled = (exit: Exit.Exit<unknown, unknown>): unknown =>
  Exit.isSuccess(exit) ? exit.value : Cause.pretty(exit.cause).split("\n")[0];

const relay = (options: {
  readonly Pages: ReturnType<typeof pagesOf>["Pages"];
  readonly lefts: ReadonlyArray<Deferred.Deferred<unknown>>;
  readonly started: Effect.Effect<void>;
  readonly after: Effect.Effect<void>;
  readonly shut: Effect.Effect<void>;
}) => {
  const { Pages, lefts, started, after, shut } = options;
  const leaving = <R>(called: Effect.Effect<unknown, unknown, R>) =>
    Effect.forEach(lefts, (left) =>
      Effect.forkDetach(
        Effect.flatMap(Effect.exit(called), (exit) => Deferred.succeed(left, settled(exit))),
        { startImmediately: true },
      ),
    ).pipe(Effect.andThen(started), Effect.andThen(after), Effect.as({}));
  return Plugin.define(Relay, {
    requires: [Pages],
    setup: () =>
      Effect.succeed({
        run: { run: () => leaving(Delegate.call("pages_print", {})) },
        pass: { run: () => leaving(Actions.call(Pages.actions.print, {})) },
        close: { run: () => Effect.as(shut, {}) },
      }),
  });
};

const gate = Effect.all({ entered: Deferred.make<void>(), opened: Deferred.make<void>() });

type Gate = Effect.Success<typeof gate>;

const passing = ({ entered, opened }: Gate) =>
  Deferred.succeed(entered, undefined).pipe(Effect.andThen(Deferred.await(opened)));

const entered = (gates: ReadonlyArray<Gate>) =>
  Effect.forEach(gates, (gate) => Deferred.await(gate.entered), { discard: true });

const queued = (gates: ReadonlyArray<Gate>) =>
  Effect.map(Queue.unbounded<Gate>(), (queue) => {
    Queue.offerAllUnsafe(queue, gates);
    return Effect.flatMap(Queue.take(queue), passing);
  });

const closing = (
  close: Effect.Effect<void>,
  closed: Effect.Effect<void>,
  gates: ReadonlyArray<Gate>,
) =>
  Effect.forkDetach(
    Effect.forEach(gates, ({ opened }) =>
      Effect.raceFirst(closed, Effect.repeat(Effect.yieldNow, { times: 100 })).pipe(
        Effect.andThen(Deferred.succeed(opened, undefined)),
      ),
    ),
    { startImmediately: true },
  ).pipe(Effect.andThen(close), Effect.andThen(Effect.never));

const printed = {
  outcome: { _tag: "Success", output: { note: "printed" } },
  text: '{"note":"printed"}',
};

const nested = (id: string) => `nested ${id} of c1 pages_print {} => {"note":"printed"}`;

const lefts = (count: number) =>
  Effect.forEach(Array.from({ length: count }), () => Deferred.make<unknown>());

describe("closing the core layer during a call made from a fiber its handler detached", () => {
  it.effect(
    "writes the row of each delegated call whose output is still encoding, after their parent returned",
    () =>
      Effect.gen(function* () {
        const gates = [yield* gate, yield* gate];
        const left = yield* lefts(2);
        const { Pages, pages } = pagesOf(Effect.void, yield* queued(gates));
        const lines = yield* shutdown({
          answers: [reply(call("c1", "relay_run", {})), reply(call("c2", "relay_close", {}))],
          plugins: (close, closed) => [
            pages,
            relay({
              Pages,
              lefts: left,
              started: entered(gates),
              after: Effect.void,
              shut: closing(close, closed, gates),
            }),
          ],
        });
        expect({ lines, answers: yield* Effect.forEach(left, Deferred.await) }).toStrictEqual({
          lines: [
            "input Print a test page.",
            "run-start",
            "Reply c1:relay_run",
            "result c1 {}",
            "Reply c2:relay_close",
            nested("c1/1"),
            nested("c1/2"),
          ],
          answers: [printed, printed],
        });
      }),
  );

  it.effect(
    "writes the row of a delegated call whose output is still encoding, as its parent is stopped",
    () =>
      Effect.gen(function* () {
        const gates = [yield* gate];
        const left = yield* lefts(1);
        const { Pages, pages } = pagesOf(Effect.void, yield* queued(gates));
        const lines = yield* shutdown({
          answers: [reply(call("c1", "relay_run", {}))],
          plugins: (close, closed) => [
            pages,
            relay({
              Pages,
              lefts: left,
              started: entered(gates),
              after: closing(close, closed, gates),
              shut: Effect.void,
            }),
          ],
        });
        expect({ lines, answers: yield* Effect.forEach(left, Deferred.await) }).toStrictEqual({
          lines: ["input Print a test page.", "run-start", "Reply c1:relay_run", nested("c1/1")],
          answers: [printed],
        });
      }),
  );

  it.effect(
    "writes the row of a delegated call whose handler returned while a fiber it forked cleans up",
    () =>
      Effect.gen(function* () {
        const cleanup = yield* gate;
        const gates = [cleanup];
        const left = yield* lefts(1);
        const { Pages, pages } = pagesOf(
          Effect.forkChild(
            Effect.onInterrupt(Effect.never, () => passing(cleanup)),
            { startImmediately: true },
          ),
          Effect.void,
        );
        const lines = yield* shutdown({
          answers: [reply(call("c1", "relay_run", {})), reply(call("c2", "relay_close", {}))],
          plugins: (close, closed) => [
            pages,
            relay({
              Pages,
              lefts: left,
              started: entered(gates),
              after: Effect.void,
              shut: closing(close, closed, gates),
            }),
          ],
        });
        expect({ lines, answers: yield* Effect.forEach(left, Deferred.await) }).toStrictEqual({
          lines: [
            "input Print a test page.",
            "run-start",
            "Reply c1:relay_run",
            "result c1 {}",
            "Reply c2:relay_close",
            nested("c1/1"),
          ],
          answers: [printed],
        });
      }),
  );

  it.effect("hands back the output of an Actions.call whose output is still encoding", () =>
    Effect.gen(function* () {
      const gates = [yield* gate];
      const left = yield* lefts(1);
      const { Pages, pages } = pagesOf(Effect.void, yield* queued(gates));
      const lines = yield* shutdown({
        answers: [reply(call("c1", "relay_pass", {})), reply(call("c2", "relay_close", {}))],
        plugins: (close, closed) => [
          pages,
          relay({
            Pages,
            lefts: left,
            started: entered(gates),
            after: Effect.void,
            shut: closing(close, closed, gates),
          }),
        ],
      });
      expect({ lines, answers: yield* Effect.forEach(left, Deferred.await) }).toStrictEqual({
        lines: [
          "input Print a test page.",
          "run-start",
          "Reply c1:relay_pass",
          "result c1 {}",
          "Reply c2:relay_close",
        ],
        answers: [{ note: "printed" }],
      });
    }),
  );
});

const Holder = Plugin.api("test/holder", {
  actions: {
    hold: Action.command({
      description: "Hold the printer until stopped.",
      expose: "eager",
      output: Schema.Struct({}),
    }),
  },
});

const holder = (holding: Deferred.Deferred<void>, stopped: Effect.Effect<void>) =>
  Plugin.define(Holder, {
    setup: () =>
      Effect.succeed({
        hold: {
          run: () =>
            Deferred.succeed(holding, undefined).pipe(
              Effect.andThen(Effect.never),
              Effect.onInterrupt(() => stopped),
            ),
        },
      }),
  });

describe("closing the core layer while another session's run is in a call", () => {
  it.effect(
    "stops that run before it waits for a call whose output encoding waits on that stop",
    () =>
      Effect.gen(function* () {
        const s2 = sessionId("S2");
        const holding = yield* Deferred.make<void>();
        const released = yield* Deferred.make<void>();
        const events: Array<string> = [];
        const note = (event: string) => Effect.sync(() => events.push(event));
        const lines = yield* shutdown({
          answers: [reply(call("c1", "pages_print", {})), reply(call("c1", "holder_hold", {}))],
          plugins: (close) => [
            pagesOf(
              Sessions.create({ id: s2, cwd: "/work/S2" }).pipe(
                Effect.andThen(Sessions.send(s2, input("N2", "Hold the printer."))),
                Effect.orDie,
                Effect.andThen(Deferred.await(holding)),
              ),
              close.pipe(
                Effect.andThen(
                  Effect.raceFirst(
                    Deferred.await(released),
                    Effect.asVoid(Effect.repeat(Effect.yieldNow, { times: 100 })),
                  ),
                ),
                Effect.andThen(note("the note encoded")),
              ),
            ).pages,
            holder(
              holding,
              note("the other run stopped").pipe(
                Effect.andThen(Deferred.succeed(released, undefined)),
              ),
            ),
          ],
        });
        expect({ lines, events }).toStrictEqual({
          lines: [
            "input Print a test page.",
            "run-start",
            "Reply c1:pages_print",
            'result c1 {"note":"printed"}',
          ],
          events: ["the other run stopped", "the note encoded"],
        });
      }),
  );
});
