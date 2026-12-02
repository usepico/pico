import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Scheduler from "effect/Scheduler";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import {
  Action,
  Actions,
  Decision,
  type Entry,
  Hooks,
  Plugin,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { input, sessionId, tempFile } from "../test/fixtures.ts";
import { type CallView, Echo, echo, Seen, seen } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import {
  call,
  type Answer,
  linesOf,
  model,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const s1 = sessionId("S1");
const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

const Tools = Plugin.api("test/tools", {
  actions: {
    whoami: Action.query({
      description: "Return the call as its handler sees it.",
      expose: "eager",
      session: true,
      input: Schema.Struct({}),
      output: Schema.Struct({
        id: Schema.String,
        session: Schema.String,
        by: Schema.Json,
        root: Schema.Json,
      }),
    }),
    gauge: Action.query({
      description: "Read the toner gauge.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({ level: Schema.Number }),
    }),
    peek: Action.query({
      description: "Only for plugins.",
      expose: "never",
      input: Schema.Struct({}),
      output: Schema.Struct({}),
    }),
  },
});

const tools = Plugin.define(Tools, {
  setup: () =>
    Effect.succeed({
      whoami: {
        run: (_input, { id, session, by, root }) => Effect.succeed({ id, session, by, root }),
      },
      gauge: { run: () => Effect.succeed({ level: Number.NaN }) },
      peek: { run: () => Effect.succeed({}) },
    }),
});

const Profile = Plugin.api("test/profile", {});
const withoutEcho = Plugin.define(Profile, {
  setup: () =>
    Hooks.context({
      init: (context) =>
        Effect.succeed({
          ...context,
          actions: context.actions.filter(({ name }) => name !== Echo.actions.echo.name),
        }),
      entry: (context) => Effect.succeed(context),
    }),
});

const conversation = (
  answers: ReadonlyArray<Answer>,
  plugins: Parameters<typeof probe>[0]["plugins"] = [tools, echo],
) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    yield* provider.answer(...answers);
    return {
      provider,
      layer: probe({ plugins: [provider.plugin, models(), ...(plugins ?? [])] }),
    };
  });

const firstRun = Effect.gen(function* () {
  yield* Sessions.create({ id: s1, cwd: "/work/S1" });
  yield* Sessions.send(s1, input("N1", "Is the printer back?"));
  return yield* transcriptOnce(s1, runEnds(1));
});

const settled = (entries: ReadonlyArray<Entry>) => {
  const last = entries.at(-1);
  const seen = entries.findLast((entry) => entry.kind === "model-result");
  return (
    last?.kind === "run-end" &&
    seen?.kind === "model-result" &&
    entries.every((entry) => entry.kind !== "input" || entry.seq <= seen.data.seen)
  );
};

const withMillis = (real: Clock.Clock, currentTimeMillis: Effect.Effect<number>): Clock.Clock => ({
  currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe(),
  currentTimeMillis,
  currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
  currentTimeNanos: real.currentTimeNanos,
  monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
  monotonicTimeNanos: real.monotonicTimeNanos,
  sleep: (duration) => real.sleep(duration),
});

const runStartsBetweenRunEnds = (entries: ReadonlyArray<Entry>) => {
  let open = false;
  for (const entry of entries) {
    if (entry.kind === "run-start") {
      if (open) return false;
      open = true;
    }
    if (entry.kind === "run-end") open = false;
  }
  return true;
};

describe("Sessions.send", () => {
  it.effect("wakes one run for two inputs sent at once, and returns before the run ends", () =>
    Effect.gen(function* () {
      const asked = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const { layer } = yield* conversation([
        Deferred.succeed(asked, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.as(reply(text("Yes."))),
        ),
        reply(text("Still yes.")),
      ]);
      const { before, after } = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        const sent = yield* Effect.all(
          [
            Sessions.send(s1, input("N1", "Is the printer back?")),
            Sessions.send(s1, input("N2", "And the scanner?")),
          ],
          { concurrency: "unbounded" },
        ).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1));
        yield* Deferred.await(asked);
        const before = yield* Transcript.read(s1);
        expect(
          before.filter((entry) => entry.kind === "input").map((entry) => entry.seq),
        ).toStrictEqual(sent.toSorted((a, b) => a - b));
        yield* Deferred.succeed(release, undefined);
        return { before, after: yield* transcriptOnce(s1, settled) };
      }).pipe(Effect.provide(layer));
      expect(before.filter((entry) => entry.kind === "run-start")).toHaveLength(1);
      expect(runStartsBetweenRunEnds(after)).toBe(true);
    }),
  );

  it.effect(
    "starts the next run for an input that arrives while a run ends, whatever step the run is at",
    () =>
      Effect.gen(function* () {
        const shapes = new Set<string>();
        let after = false;
        for (let delay = 0; !after; delay++) {
          const { layer } = yield* conversation([reply(text("Yes.")), reply(text("Yes again."))]);
          const stepping = Layer.provide(layer, Layer.succeed(Scheduler.MaxOpsBeforeYield, 1));
          const entries = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Sessions.send(s1, input("N1", "Is the printer back?"));
            yield* Effect.repeat(Effect.yieldNow, { times: delay });
            yield* Sessions.send(s1, input("N2", "And the scanner?"));
            return yield* transcriptOnce(s1, settled);
          }).pipe(Effect.provide(stepping));
          expect(runStartsBetweenRunEnds(entries)).toBe(true);
          const lines = linesOf(entries);
          shapes.add(lines.join(" | "));
          after = lines.indexOf("input And the scanner?") > lines.indexOf("run-end Done");
        }
        const [n1, n2] = ["input Is the printer back?", "input And the scanner?"];
        const next = "run-start | Reply Yes again. | run-end Done";
        const whileEnding = `${n1} | run-start | Reply Yes. | ${n2} | run-end Done | ${next}`;
        expect([...shapes].filter((shape) => shape !== whileEnding)).toStrictEqual(
          [
            `${n1} | run-start | ${n2} | Reply Yes. | run-end Done`,
            `${n1} | run-start | ${n2} | Reply Yes. | run-end Done | ${next}`,
            `${n1} | run-start | Reply Yes. | run-end Done | ${n2} | ${next}`,
          ].filter((shape) => shapes.has(shape)),
        );
        expect(shapes.has(whileEnding)).toBe(true);
      }),
  );

  it.effect("of an input id the session already has returns its first seq and starts no run", () =>
    Effect.gen(function* () {
      const { layer } = yield* conversation([reply(text("Yes.")), reply(text("Again."))]);
      const { first, again, entries } = yield* Effect.gen(function* () {
        const entries = yield* firstRun;
        const again = yield* Sessions.send(s1, input("N1", "Is the printer back yet?"));
        yield* Effect.repeat(Effect.yieldNow, { times: 20 });
        return { first: entries[0]?.seq, again, entries: yield* Transcript.read(s1) };
      }).pipe(Effect.provide(layer));
      expect(again).toBe(first);
      expect(linesOf(entries)).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Reply Yes.",
        "run-end Done",
      ]);
    }),
  );

  it.effect(
    "interrupted at any step writes its input only with a run, so a retry of the input settles",
    () =>
      Effect.gen(function* () {
        let returned = false;
        for (let steps = 0; !returned; steps++) {
          const { layer } = yield* conversation([reply(text("Yes."))]);
          const stepping = Layer.provide(layer, Layer.succeed(Scheduler.MaxOpsBeforeYield, 1));
          const entries = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            const sending = yield* Effect.forkChild(
              Sessions.send(s1, input("N1", "Is the printer back?")),
            );
            yield* Effect.repeat(Effect.yieldNow, { times: steps });
            yield* Fiber.interrupt(sending);
            returned = Exit.isSuccess(yield* Fiber.await(sending));
            yield* Sessions.send(s1, input("N1", "Is the printer back?"));
            return yield* transcriptOnce(s1, settled);
          }).pipe(Effect.provide(stepping));
          expect(linesOf(entries)).toStrictEqual([
            "input Is the printer back?",
            "run-start",
            "Reply Yes.",
            "run-end Done",
          ]);
        }
      }),
  );

  it.effect("to one session goes through while a send to another session holds its lock", () =>
    Effect.gen(function* () {
      const s2 = sessionId("S2");
      const { layer } = yield* conversation([reply(text("Yes.")), reply(text("Yes."))]);
      const reached = yield* Deferred.make<void>();
      const release = yield* Deferred.make<void>();
      const real = yield* Clock.Clock;
      const paused = withMillis(
        real,
        Deferred.succeed(reached, undefined).pipe(
          Effect.andThen(Deferred.await(release)),
          Effect.andThen(real.currentTimeMillis),
        ),
      );
      const { first, second } = yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s1, cwd: "/work/S1" });
        yield* Sessions.create({ id: s2, cwd: "/work/S2" });
        const holding = yield* Effect.forkChild(
          Sessions.send(s1, input("N1", "Is the printer back?")).pipe(
            Effect.provideService(Clock.Clock, paused),
          ),
        );
        yield* Deferred.await(reached);
        const other = yield* Effect.forkChild(Sessions.send(s2, input("M1", "And the scanner?")));
        for (let polls = 0; polls < 100 && other.pollUnsafe() === undefined; polls++)
          yield* Effect.yieldNow;
        const passed = other.pollUnsafe() !== undefined;
        yield* Deferred.succeed(release, undefined);
        yield* Fiber.join(holding);
        expect(passed).toBe(true);
        return {
          first: yield* transcriptOnce(s1, settled),
          second: yield* transcriptOnce(s2, settled),
        };
      }).pipe(Effect.provide(layer));
      expect(linesOf(first).slice(0, 2)).toStrictEqual(["input Is the printer back?", "run-start"]);
      expect(linesOf(second).slice(0, 2)).toStrictEqual(["input And the scanner?", "run-start"]);
    }),
  );
});

describe("a call in a Reply", () => {
  it.effect("runs with by and root Model, naming the reply and its seen, and the session", () =>
    Effect.gen(function* () {
      const { layer } = yield* conversation([
        reply(call("c1", "tools_whoami", {})),
        reply(text("Done.")),
      ]);
      const entries = yield* firstRun.pipe(Effect.provide(layer));
      const [, runStart, asking, answered] = entries;
      const by = { _tag: "Model", reply: asking?.seq, seen: runStart?.seq };
      expect(answered?.data).toStrictEqual({
        _tag: "Direct",
        call: "c1",
        outcome: { _tag: "Success", output: { id: "c1", session: s1, by, root: by } },
      });
    }),
  );

  it.effect(
    "gets invalid when it names an unknown action or one this model call was not offered",
    () =>
      Effect.gen(function* () {
        const { provider, layer } = yield* conversation(
          [
            reply(
              call("c1", "notes_remove", {}),
              call("c2", "tools_peek", {}),
              call("c3", "echo_echo", { text: "Hi" }),
              call("c4", "tools_whoami", {}),
            ),
            reply(text("Done.")),
          ],
          [tools, echo, withoutEcho],
        );
        const entries = yield* firstRun.pipe(Effect.provide(layer));
        expect(linesOf(entries).slice(3, 6)).toStrictEqual([
          "result c1 invalid: unknown action notes_remove",
          "result c2 invalid: tools_peek was not offered to the model",
          "result c3 invalid: echo_echo was not offered to the model",
        ]);
        expect(linesOf(entries)[6]).toMatch(/^result c4 \{"id":"c4"/u);
        expect(provider.received[0]?.actions.map(({ name }) => name)).toStrictEqual([
          "tools_gauge",
          "tools_whoami",
        ]);
      }),
  );

  it.effect("whose handler interrupts itself gets an interrupted result, and the run goes on", () =>
    Effect.gen(function* () {
      const Queue = Plugin.api("test/queue", {
        actions: {
          stop: Action.command({
            description: "Stop the print queue.",
            expose: "eager",
            input: Schema.Struct({}),
            output: Schema.Struct({}),
          }),
        },
      });
      const queue = Plugin.define(Queue, {
        setup: () => Effect.succeed({ stop: { run: () => Effect.interrupt } }),
      });
      const { layer } = yield* conversation(
        [reply(call("c1", "queue_stop", {})), reply(text("The queue stopped."))],
        [queue],
      );
      expect(linesOf(yield* firstRun.pipe(Effect.provide(layer)))).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Reply c1:queue_stop",
        "result c1 interrupted: queue_stop was interrupted",
        "Reply The queue stopped.",
        "run-end Done",
      ]);
    }),
  );
});

describe("a call in a Reply, under action.call handlers", () => {
  it.effect("is decided by them, and they see root Model", () =>
    Effect.gen(function* () {
      const Guard = Plugin.api("test/guard", {});
      const guard = Plugin.define(Guard, {
        setup: () =>
          Hooks.actionCall.on({ _tag: "Eq", target: "/root/_tag", is: "Model" }, () =>
            Effect.succeed(Decision.block("models may not ask who they are")),
          ),
      });
      const { layer } = yield* conversation(
        [reply(call("c1", "tools_whoami", {})), reply(text("Done."))],
        [tools, guard],
      );
      const entries = yield* firstRun.pipe(Effect.provide(layer));
      expect(linesOf(entries)[3]).toBe("result c1 denied: models may not ask who they are");
    }),
  );
});

describe("a run woken from inside a call", () => {
  it.effect("starts a call chain of its own, apart from the call that woke it", () =>
    Effect.gen(function* () {
      const s2 = sessionId("S2");
      const views: Array<CallView> = [];
      const hookRan = yield* Deferred.make<void>();
      const Waker = Plugin.api("test/waker", {
        actions: {
          wake: Action.command({
            description: "Wake the other session.",
            expose: "eager",
            input: Schema.Struct({}),
            output: Schema.Struct({}),
          }),
        },
      });
      const waker = Plugin.define(Waker, {
        setup: () =>
          Effect.succeed({
            wake: {
              run: () =>
                Sessions.send(s2, input("M1", "Check the scanner.")).pipe(
                  Effect.andThen(Deferred.await(hookRan)),
                  Effect.as({}),
                  Effect.orDie,
                ),
            },
          }),
      });
      const Watcher = Plugin.api("test/watcher", {});
      const watcher = Plugin.define(Watcher, {
        requires: [Seen],
        setup: () =>
          Hooks.context({
            init: (context) =>
              context.session.id !== s2
                ? Effect.succeed(context)
                : Actions.call(Seen.actions.seen, {}).pipe(
                    Effect.tap((view) => Effect.sync(() => views.push(view))),
                    Effect.andThen(Deferred.succeed(hookRan, undefined)),
                    Effect.as(context),
                  ),
            entry: (context) => Effect.succeed(context),
          }),
      });
      const provider = yield* scripted();
      yield* provider.answer(reply(call("c1", "waker_wake", {})), reply(text("Done.")));
      yield* Effect.gen(function* () {
        yield* Sessions.create({ id: s2, cwd: "/work/S2" });
        yield* firstRun;
      }).pipe(
        Effect.provide(
          probe({ plugins: [provider.plugin, models(model, s1), seen, waker, watcher] }),
        ),
      );
      const watching = { _tag: "Plugin", id: "test/watcher" };
      expect(views.map(({ by, root, parent }) => ({ by, root, parent }))).toStrictEqual([
        { by: watching, root: watching, parent: undefined },
      ]);
    }),
  );
});

const errors = <A, E, R>(body: (logs: ReadonlyArray<string>) => Effect.Effect<A, E, R>) => {
  const logs: string[] = [];
  const collector = Logger.make<unknown, void>(({ logLevel, message }) => {
    if (logLevel === "Error") logs.push(String(Array.isArray(message) ? message[0] : message));
  });
  return Effect.provide(body(logs), Logger.layer([collector]));
};

describe("a run that stops on an error inside the loop", () => {
  it.effect(
    "ends through end: every unanswered call of the last Reply gets interrupted, then run-end Failed",
    () =>
      errors((logs) =>
        Effect.gen(function* () {
          const { layer } = yield* conversation([
            reply(call("c1", "tools_whoami", {})),
            reply(
              call("c2", "tools_whoami", {}),
              call("c3", "tools_gauge", {}),
              call("c4", "tools_whoami", {}),
            ),
          ]);
          const entries = yield* firstRun.pipe(Effect.provide(layer));
          const lines = linesOf(entries);
          expect(lines.slice(0, 3)).toStrictEqual([
            "input Is the printer back?",
            "run-start",
            "Reply c1:tools_whoami",
          ]);
          expect(lines[3]).toMatch(/^result c1 \{"id":"c1"/u);
          expect(lines[4]).toBe("Reply c2:tools_whoami c3:tools_gauge c4:tools_whoami");
          expect(lines[5]).toMatch(/^result c2 \{"id":"c2"/u);
          expect(lines.slice(6, 8)).toStrictEqual([
            "result c3 interrupted: the run ended before this call's result was written",
            "result c4 interrupted: the run ended before this call's result was written",
          ]);
          expect(lines[8]).toMatch(/^run-end Failed: ./u);
          expect(lines).toHaveLength(9);
          expect(logs).toStrictEqual(["the run stopped on an error"]);
        }),
      ),
  );

  it.effect("ends Failed when the provider's result does not encode, writing no model-result", () =>
    errors((logs) =>
      Effect.gen(function* () {
        const { layer } = yield* conversation([
          {
            _tag: "Reply",
            content: [text("Yes.")],
            stop: "end",
            usage: { ...usage, input: Number.NaN },
          },
        ]);
        const lines = linesOf(yield* firstRun.pipe(Effect.provide(layer)));
        expect(lines.slice(0, 2)).toStrictEqual(["input Is the printer back?", "run-start"]);
        expect(lines[2]).toMatch(/^run-end Failed: ./u);
        expect(lines).toHaveLength(3);
        expect(logs).toStrictEqual(["the run stopped on an error"]);
      }),
    ),
  );
});

const Slow = Plugin.api("test/slow", {
  actions: {
    print: Action.command({
      description: "Print a test page.",
      expose: "eager",
      input: Schema.Struct({}),
      output: Schema.Struct({ pages: Schema.Int }),
    }),
  },
});

const shutdown = (
  print: (close: Effect.Effect<void>) => Effect.Effect<{ readonly pages: number }>,
  clock: (close: Effect.Effect<void>, real: Clock.Clock) => Clock.Clock = (_, real) => real,
) =>
  Effect.gen(function* () {
    const database = yield* tempFile;
    const provider = yield* scripted();
    yield* provider.answer(reply(call("c1", "slow_print", {})), reply(text("Printed.")));
    const scope = yield* Scope.make();
    const closed = yield* Deferred.make<void>();
    const close = Effect.asVoid(
      Effect.forkDetach(
        Scope.close(scope, Exit.void).pipe(Effect.andThen(Deferred.succeed(closed, undefined))),
        { startImmediately: true },
      ),
    );
    const slow = Plugin.define(Slow, {
      setup: () => Effect.succeed({ print: { run: () => print(close) } }),
    });
    const real = yield* Clock.Clock;
    const context = yield* Layer.buildWithScope(
      probe({ database, plugins: [provider.plugin, models(), slow] }),
      scope,
    ).pipe(Effect.provideService(Clock.Clock, clock(close, real)));
    yield* Effect.gen(function* () {
      yield* Sessions.create({ id: s1, cwd: "/work/S1" });
      yield* Sessions.send(s1, input("N1", "Print a test page."));
    }).pipe(Effect.provideContext(context));
    yield* Deferred.await(closed);
    return linesOf(yield* Transcript.read(s1).pipe(Effect.provide(probe({ database }))));
  });

describe("closing the core layer", () => {
  it.effect("interrupts a call still running and writes nothing for it", () =>
    Effect.gen(function* () {
      const stopped = yield* Deferred.make<void>();
      expect(
        yield* shutdown((close) =>
          Effect.andThen(close, Effect.never).pipe(
            Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
          ),
        ),
      ).toStrictEqual(["input Print a test page.", "run-start", "Reply c1:slow_print"]);
      expect(yield* Deferred.isDone(stopped)).toBe(true);
    }),
  );

  it.effect("while a returned call's result is written still writes it, and nothing after it", () =>
    Effect.gen(function* () {
      let returned = false;
      const tripwire = (close: Effect.Effect<void>, real: Clock.Clock): Clock.Clock =>
        withMillis(
          real,
          Effect.suspend(() => {
            if (!returned) return real.currentTimeMillis;
            returned = false;
            return Effect.andThen(close, real.currentTimeMillis);
          }),
        );
      expect(
        yield* shutdown(
          () =>
            Effect.sync(() => {
              returned = true;
              return { pages: 1 };
            }),
          tripwire,
        ),
      ).toStrictEqual([
        "input Print a test page.",
        "run-start",
        "Reply c1:slow_print",
        'result c1 {"pages":1}',
      ]);
    }),
  );
});
