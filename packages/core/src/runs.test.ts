import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { Action, Actions, Hooks, Plugin, type ProviderResult, Sessions } from "@pico/plugin-api";
import { conversation, errors, firstRun, s1, tools } from "../test/conversation.ts";
import { transcriptIn } from "../test/file.ts";
import { input, sessionId, tempFile, withMillis } from "../test/fixtures.ts";
import { type CallView, Seen, seen } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import {
  call,
  linesOf,
  model,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };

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

describe("a run that stops on an error inside the loop", () => {
  it.effect(
    "ends through end: every unanswered call of the last Reply gets interrupted, then run-end Failed",
    () =>
      errors((logs) =>
        Effect.gen(function* () {
          const database = yield* tempFile;
          const provider = yield* scripted();
          yield* provider.answer(
            reply(call("c1", "tools_whoami", {})),
            reply(
              call("c2", "tools_whoami", {}),
              call("c3", "tools_whoami", {}),
              call("c4", "tools_whoami", {}),
            ),
          );
          const entries = yield* Effect.gen(function* () {
            const raw = new Database(database);
            raw.run(`
              CREATE TRIGGER no_c3 BEFORE INSERT ON entries
              WHEN NEW.kind = 'action-result'
                AND json_extract(NEW.data, '$.call') = 'c3'
                AND json_extract(NEW.data, '$.outcome._tag') = 'Success'
              BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END
            `);
            raw.close();
            return yield* firstRun;
          }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models(), tools] })));
          const lines = linesOf(entries);
          expect(lines.slice(0, 3)).toStrictEqual([
            "input Is the printer back?",
            "run-start",
            "Reply c1:tools_whoami",
          ]);
          expect(lines[3]).toMatch(/^result c1 \{"id":"c1"/u);
          expect(lines[4]).toBe("Reply c2:tools_whoami c3:tools_whoami c4:tools_whoami");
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

  it.effect(
    "and whose run-end fails to write keeps none of the interrupted results end wrote with it",
    () =>
      errors((logs) =>
        Effect.gen(function* () {
          const database = yield* tempFile;
          const provider = yield* scripted();
          yield* provider.answer(
            reply(call("c1", "tools_whoami", {}), call("c2", "tools_whoami", {})),
          );
          const entries = yield* Effect.gen(function* () {
            const raw = new Database(database);
            raw.run(`
              CREATE TRIGGER no_c1 BEFORE INSERT ON entries
              WHEN NEW.kind = 'action-result'
                AND json_extract(NEW.data, '$.call') = 'c1'
                AND json_extract(NEW.data, '$.outcome._tag') = 'Success'
              BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END
            `);
            raw.run(`
              CREATE TRIGGER no_run_end BEFORE INSERT ON entries WHEN NEW.kind = 'run-end'
              BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END
            `);
            raw.close();
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Sessions.send(s1, input("N1", "Is the printer back?"));
            return yield* transcriptOnce(s1, () => logs.length >= 2);
          }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models(), tools] })));
          expect(linesOf(entries)).toStrictEqual([
            "input Is the printer back?",
            "run-start",
            "Reply c1:tools_whoami c2:tools_whoami",
          ]);
          expect(logs).toStrictEqual([
            "the run stopped on an error",
            "the run could not end, so it stays open in pico.db until an interrupt closes it or recovery resumes it",
          ]);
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

const nested = (depth: number): Schema.Json => {
  let value: Schema.Json = "bottom";
  for (let level = 0; level < depth; level++) value = { level: value };
  return value;
};

const Archive = Plugin.api("test/archive", {
  actions: {
    keep: Action.command({
      description: "Keep a note.",
      expose: "eager",
      input: Schema.Struct({ note: Schema.Json }),
      output: Schema.Struct({ kept: Schema.Boolean }),
    }),
  },
});

const archive = Plugin.define(Archive, {
  setup: () => Effect.succeed({ keep: { run: () => Effect.succeed({ kept: true }) } }),
});

describe("the end of a run", () => {
  it.effect(
    "commits its run-end with the next run's run-start, so a run-start that fails leaves no run-end",
    () =>
      errors((logs) =>
        Effect.gen(function* () {
          const database = yield* tempFile;
          const asked = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const provider = yield* scripted();
          yield* provider.answer(
            Deferred.succeed(asked, undefined).pipe(
              Effect.andThen(Deferred.await(release)),
              Effect.as(reply(text("Yes."))),
            ),
          );
          const entries = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Sessions.send(s1, input("N1", "Is the printer back?"));
            yield* Deferred.await(asked);
            yield* Sessions.send(s1, input("N2", "And the scanner?"));
            const raw = new Database(database);
            raw.run(`
              CREATE TRIGGER no_run_start BEFORE INSERT ON entries WHEN NEW.kind = 'run-start'
              BEGIN SELECT RAISE(ABORT, 'disk I/O error'); END
            `);
            raw.close();
            yield* Deferred.succeed(release, undefined);
            return yield* transcriptOnce(s1, () => logs.length > 0);
          }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models()] })));
          expect(linesOf(entries)).toStrictEqual([
            "input Is the printer back?",
            "run-start",
            "input And the scanner?",
            "Reply Yes.",
          ]);
          expect(logs).toStrictEqual([
            "the run could not end, so it stays open in pico.db until an interrupt closes it or recovery resumes it",
          ]);
        }),
      ),
  );

  it.effect(
    "starts the next run for a waiting input though the run's model-results nest 2000 levels deep",
    () =>
      errors((logs) =>
        Effect.gen(function* () {
          const asked = yield* Deferred.make<void>();
          const release = yield* Deferred.make<void>();
          const { provider, layer } = yield* conversation(
            [
              reply(call("c1", "archive_keep", { note: nested(2000) })),
              Deferred.succeed(asked, undefined).pipe(
                Effect.andThen(Deferred.await(release)),
                Effect.as<ProviderResult>({
                  _tag: "Reply",
                  content: [text("Kept.")],
                  stop: "end",
                  usage,
                  native: nested(2000),
                }),
              ),
              reply(text("The scanner is back too.")),
              reply(text("The toner is low.")),
            ],
            [archive],
          );
          const entries = yield* Effect.gen(function* () {
            yield* Sessions.create({ id: s1, cwd: "/work/S1" });
            yield* Sessions.send(s1, input("N1", "Keep this note."));
            yield* Deferred.await(asked);
            yield* Sessions.send(s1, input("N2", "And the scanner?"));
            yield* Deferred.succeed(release, undefined);
            yield* transcriptOnce(s1, runEnds(2));
            yield* Sessions.send(s1, input("N3", "How is the toner?"));
            return yield* transcriptOnce(s1, runEnds(3));
          }).pipe(Effect.provide(layer));
          expect(linesOf(entries)).toStrictEqual([
            "input Keep this note.",
            "run-start",
            "Reply c1:archive_keep",
            'result c1 {"kept":true}',
            "input And the scanner?",
            "Reply Kept.",
            "run-end Done",
            "run-start",
            "Reply The scanner is back too.",
            "run-end Done",
            "input How is the toner?",
            "run-start",
            "Reply The toner is low.",
            "run-end Done",
          ]);
          expect(
            provider.received[2]?.messages.flatMap((message) =>
              message.role === "user"
                ? message.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
                : [],
            ),
          ).toStrictEqual(["Keep this note.", "And the scanner?"]);
          expect(logs).toStrictEqual([]);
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
    return linesOf(transcriptIn(database, s1));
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
