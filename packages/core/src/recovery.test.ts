import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import type * as Context from "effect/Context";
import {
  Action,
  type Entry,
  type HandlerServices,
  Lifecycle,
  Plugin,
  type SessionId,
  Sessions,
} from "@pico/plugin-api";
import { s1 } from "../test/conversation.ts";
import { noting } from "../test/delegated.ts";
import { append, transcriptIn } from "../test/file.ts";
import { input, sessionId, tempFile } from "../test/fixtures.ts";
import { printer } from "../test/printer.ts";
import { probe } from "../test/probe.ts";
import {
  type Answer,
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
import { shutdown } from "../test/shutdown.ts";

type Definition = NonNullable<Parameters<typeof probe>[0]["plugins"]>[number];

const usage = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
const restarted = "interrupted: pico restarted while this ran; it may or may not have taken effect";

const created = (database: string, sessions: ReadonlyArray<SessionId>) =>
  Effect.forEach(sessions, (id) => Sessions.create({ id, cwd: `/work/${id}` })).pipe(
    Effect.provide(probe({ database })),
  );

const leftOpen = (
  database: string,
  rows: ReadonlyArray<{ readonly kind: Entry["kind"]; readonly data: Schema.Json }>,
) =>
  Effect.gen(function* () {
    yield* created(database, [s1]);
    append(database, s1, [
      { kind: "input", data: { id: input("N0", "").id, from: "test/chat", text: "Hi." } },
      { kind: "run-start", data: {} },
      plantedReply({ type: "text", text: "Hello." }),
      { kind: "run-end", data: { _tag: "Done" } },
      { kind: "input", data: { id: input("N1", "").id, from: "test/chat", text: "Print a page." } },
      { kind: "run-start", data: {} },
      ...rows,
    ]);
  });

const plantedReply = (...content: ReadonlyArray<Schema.Json>) => ({
  kind: "model-result" as const,
  data: { _tag: "Reply", model, seen: 2, content, stop: "end", usage },
});

const settledAfterResume = (entries: ReadonlyArray<Entry>) =>
  entries.at(-1)?.kind === "run-end" && entries.some((entry) => entry.kind === "resume");

const resumed = (
  database: string,
  answers: ReadonlyArray<Answer>,
  plugins: ReadonlyArray<Definition> = [printer()],
) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    yield* provider.answer(...answers);
    const entries = yield* transcriptOnce(s1, settledAfterResume).pipe(
      Effect.provide(probe({ database, plugins: [provider.plugin, models(), ...plugins] })),
    );
    return { lines: linesOf(entries), asked: provider.received.length };
  });

const crashedDuring = (action: "status" | "print" | "reprint") =>
  Effect.gen(function* () {
    const database = yield* tempFile;
    const started = yield* Deferred.make<void>();
    const provider = yield* scripted();
    yield* provider.answer(
      reply(call("c1", `printer_${action}`, {}), call("c2", "printer_status", {})),
    );
    const blocked = Deferred.succeed(started, undefined).pipe(Effect.andThen(Effect.never));
    yield* Effect.gen(function* () {
      yield* Sessions.create({ id: s1, cwd: "/work/S1" });
      yield* Sessions.send(s1, input("N1", "Print a page."));
      yield* Deferred.await(started);
    }).pipe(
      Effect.provide(
        probe({
          database,
          plugins: [provider.plugin, models(), printer({ [action]: blocked })],
        }),
      ),
    );
    return database;
  });

describe("recovery of a run an earlier layer left open", () => {
  it.effect.each([
    { action: "status", kind: "a query" },
    { action: "reprint", kind: "a replaySafe command" },
  ] as const)(
    "reruns its first unanswered call when that is $kind, then runs the later calls and calls the model",
    ({ action }) =>
      Effect.gen(function* () {
        const database = yield* crashedDuring(action);
        const runs = yield* Ref.make(0);
        const counted = Effect.as(
          Ref.update(runs, (count) => count + 1),
          { pages: 1 },
        );
        const { lines } = yield* resumed(
          database,
          [reply(text("Done."))],
          [printer({ reprint: counted, status: Effect.as(counted, { ready: true }) })],
        );
        expect(lines).toStrictEqual([
          "input Print a page.",
          "run-start",
          `Reply c1:printer_${action} c2:printer_status`,
          "resume",
          action === "status" ? 'result c1 {"ready":true}' : 'result c1 {"pages":1}',
          'result c2 {"ready":true}',
          "Reply Done.",
          "run-end Done",
        ]);
        expect(yield* Ref.get(runs)).toBe(2);
      }),
  );

  it.effect(
    "gives its first unanswered call interrupted when that is a command not replaySafe, then runs the later calls",
    () =>
      Effect.gen(function* () {
        const database = yield* crashedDuring("print");
        const printed = yield* Ref.make(false);
        const { lines } = yield* resumed(
          database,
          [reply(text("Done."))],
          [printer({ print: Effect.as(Ref.set(printed, true), { pages: 1 }) })],
        );
        expect(lines).toStrictEqual([
          "input Print a page.",
          "run-start",
          "Reply c1:printer_print c2:printer_status",
          "resume",
          `result c1 ${restarted}`,
          'result c2 {"ready":true}',
          "Reply Done.",
          "run-end Done",
        ]);
        expect(yield* Ref.get(printed)).toBe(false);
      }),
  );

  it.effect(
    "gives its first unanswered call interrupted when the plugin that defines it is off, and checks the later calls against the loaded Context",
    () =>
      Effect.gen(function* () {
        const database = yield* crashedDuring("status");
        const { lines } = yield* resumed(database, [reply(text("Done."))], []);
        expect(lines).toStrictEqual([
          "input Print a page.",
          "run-start",
          "Reply c1:printer_status c2:printer_status",
          "resume",
          `result c1 ${restarted}`,
          "result c2 invalid: unknown action printer_status",
          "Reply Done.",
          "run-end Done",
        ]);
      }),
  );

  it.effect(
    "ends Done without a model call when its last model-result is a Reply without calls",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        yield* leftOpen(database, [plantedReply({ type: "text", text: "Printed." })]);
        const { lines, asked } = yield* resumed(database, []);
        expect(lines).toStrictEqual([
          "input Hi.",
          "run-start",
          "Reply Hello.",
          "run-end Done",
          "input Print a page.",
          "run-start",
          "Reply Printed.",
          "resume",
          "run-end Done",
        ]);
        expect(asked).toBe(0);
      }),
  );

  it.effect.each([
    { name: "no model-result", rows: [] },
    {
      name: "an Error last",
      rows: [
        plantedReply({ type: "call", id: "c1", action: "printer_status", input: {} }),
        {
          kind: "action-result" as const,
          data: {
            _tag: "Direct",
            call: "c1",
            outcome: { _tag: "Success", output: { ready: true } },
          },
        },
        {
          kind: "model-result" as const,
          data: {
            _tag: "Error",
            model,
            seen: 4,
            error: { _tag: "Transient", message: "529 Overloaded" },
          },
        },
      ],
    },
  ])("calls the model when the run has $name", ({ rows }) =>
    Effect.gen(function* () {
      const database = yield* tempFile;
      yield* leftOpen(database, rows);
      const { lines, asked } = yield* resumed(database, [reply(text("Printed."))]);
      expect(lines.slice(-3)).toStrictEqual(["resume", "Reply Printed.", "run-end Done"]);
      expect(asked).toBe(1);
    }),
  );

  it.effect(
    "counts each resume toward the stall cap, so the fifth since the last progress ends the run Failed",
    () =>
      Effect.gen(function* () {
        const outcomes = [];
        for (const earlier of [3, 4]) {
          const database = yield* tempFile;
          yield* leftOpen(database, [
            plantedReply({ type: "call", id: "c1", action: "printer_status", input: {} }),
            ...Array.from({ length: earlier }, () => ({ kind: "resume" as const, data: {} })),
          ]);
          const { lines } = yield* resumed(database, [reply(text("Ready."))]);
          outcomes.push(lines.slice(7 + earlier));
        }
        expect(outcomes).toStrictEqual([
          ["resume", 'result c1 {"ready":true}', "Reply Ready.", "run-end Done"],
          [
            "resume",
            "result c1 interrupted: the run ended before this call's result was written",
            "run-end Failed: no progress after 5 attempts",
          ],
        ]);
      }),
  );

  it.effect(
    "counts a Nested row as progress, so Errors before it do not count toward the stall cap",
    () =>
      Effect.gen(function* () {
        const outcomes = [];
        for (const nested of [false, true]) {
          const database = yield* tempFile;
          yield* leftOpen(database, [
            ...Array.from({ length: 4 }, () => ({
              kind: "model-result" as const,
              data: { _tag: "Error", model, seen: 2, error: { _tag: "Transient", message: "429" } },
            })),
            ...(nested
              ? [
                  {
                    kind: "action-result" as const,
                    data: {
                      _tag: "Nested",
                      call: "c1/1",
                      parent: "c1",
                      action: "printer_status",
                      input: {},
                      outcome: { _tag: "Success", output: { ready: true } },
                    },
                  },
                ]
              : []),
          ]);
          const { lines } = yield* resumed(database, [reply(text("Ready."))]);
          outcomes.push(lines.slice(-2));
        }
        expect(outcomes).toStrictEqual([
          ["resume", "run-end Failed: no progress after 5 attempts"],
          ["Reply Ready.", "run-end Done"],
        ]);
      }),
  );

  it.effect(
    "writes the result of a query it reruns once, though the close begins as that query's output encoding opens an interruptible region",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        yield* leftOpen(database, [
          plantedReply({ type: "call", id: "c1", action: "notes_read", input: {} }),
        ]);
        expect(
          yield* shutdown({
            answers: [reply(text("Done."))],
            plugins: (close) => [
              noting(
                Effect.interruptible(
                  Effect.andThen(close, Effect.repeat(Effect.yieldNow, { times: 100 })),
                ),
              ),
            ],
            resuming: database,
          }),
        ).toStrictEqual([
          "input Hi.",
          "run-start",
          "Reply Hello.",
          "run-end Done",
          "input Print a page.",
          "run-start",
          "Reply c1:notes_read",
          "resume",
          'result c1 {"note":"printed"}',
        ]);
      }),
  );

  it.effect("starts after every setup returned and resumes the sessions concurrently", () =>
    Effect.gen(function* () {
      const database = yield* tempFile;
      const s2 = sessionId("S2");
      yield* created(database, [s1, s2]);
      for (const session of [s1, s2])
        append(database, session, [
          { kind: "input", data: { id: input("N1", "").id, from: "test/chat", text: "Hi." } },
          { kind: "run-start", data: {} },
        ]);
      const inSetup = yield* Deferred.make<void>();
      const gate = yield* Deferred.make<void>();
      const Gated = Plugin.api("test/gated", {});
      const gated = Plugin.define(Gated, {
        setup: () =>
          Deferred.succeed(inSetup, undefined).pipe(Effect.andThen(Deferred.await(gate))),
      });
      const resumedInSetup = yield* Effect.forkChild(
        Effect.gen(function* () {
          yield* Deferred.await(inSetup);
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          const resumes = [s1, s2].flatMap((session) =>
            transcriptIn(database, session).filter((entry) => entry.kind === "resume"),
          );
          yield* Deferred.succeed(gate, undefined);
          return resumes.length;
        }),
      );
      const asked = yield* Ref.make(0);
      const both = yield* Deferred.make<void>();
      const meet = Effect.gen(function* () {
        if ((yield* Ref.updateAndGet(asked, (count) => count + 1)) === 2)
          yield* Deferred.succeed(both, undefined);
        yield* Deferred.await(both);
        return reply(text("Hello."));
      });
      const provider = yield* scripted();
      yield* provider.answer(meet, meet);
      const ends = yield* Effect.gen(function* () {
        return [
          linesOf(yield* transcriptOnce(s1, runEnds(1))),
          linesOf(yield* transcriptOnce(s2, runEnds(1))),
        ];
      }).pipe(Effect.provide(probe({ database, plugins: [gated, provider.plugin, models()] })));
      expect(yield* Fiber.join(resumedInSetup)).toBe(0);
      expect(ends).toStrictEqual([
        ["input Hi.", "run-start", "resume", "Reply Hello.", "run-end Done"],
        ["input Hi.", "run-start", "resume", "Reply Hello.", "run-end Done"],
      ]);
    }),
  );

  it.effect(
    "resumes only the runs open when it started, wherever its scan is when a resumed call sends an input to a session it has not reached",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const last = sessionId("Z0000");
        const Relay = Plugin.api("test/relay", {
          actions: {
            tell: Action.command({
              description: "Tell the last session that the page printed.",
              expose: "eager",
              replaySafe: true,
              input: Schema.Struct({ tag: Schema.String }),
              output: Schema.Struct({}),
            }),
          },
        });
        const relay = Plugin.define(Relay, {
          setup: () =>
            Effect.succeed({
              tell: {
                run: ({ tag }) =>
                  Effect.as(Effect.orDie(Sessions.send(last, input(tag, "The page printed."))), {}),
              },
            }),
        });
        yield* created(database, [s1, last]);
        const rounds = [];
        for (let round = 0; round < 16; round++) {
          yield* created(
            database,
            Array.from({ length: 20 }, (_, at) =>
              sessionId(`H${String(round * 20 + at).padStart(4, "0")}`),
            ),
          );
          append(database, s1, [
            {
              kind: "input",
              data: { id: input(`N${round}`, "").id, from: "test/chat", text: "Tell them." },
            },
            { kind: "run-start", data: {} },
            plantedReply({
              type: "call",
              id: "c1",
              action: "relay_tell",
              input: { tag: `M${round}` },
            }),
          ]);
          const provider = yield* scripted();
          yield* provider.answer(reply(text("Done.")), reply(text("Done.")));
          const outcome = yield* Effect.gen(function* () {
            yield* transcriptOnce(s1, runEnds(round + 1));
            const lines = linesOf(yield* transcriptOnce(last, runEnds(round + 1)));
            yield* Effect.repeat(Effect.yieldNow, { times: 50 });
            return {
              lines: lines.slice(round * 4),
              asked: provider.received.map((context) => context.session.id).sort(),
            };
          }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models(), relay] })));
          rounds.push(outcome);
        }
        expect(rounds).toStrictEqual(
          rounds.map(() => ({
            lines: ["input The page printed.", "run-start", "Reply Done.", "run-end Done"],
            asked: [s1, last],
          })),
        );
      }),
  );

  it.effect(
    "keeps an input a plugin sends while the layer closes, and the next layer runs it",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const services = yield* Deferred.make<Context.Context<HandlerServices>>();
        const Reporter = Plugin.api("test/reporter", {});
        const reporter = Plugin.define(Reporter, {
          setup: () =>
            Effect.gen(function* () {
              yield* Lifecycle.afterStartup(
                Effect.flatMap(Effect.context<HandlerServices>(), (own) =>
                  Deferred.succeed(services, own),
                ),
              );
              yield* Effect.addFinalizer(() =>
                Effect.flatMap(Deferred.await(services), (own) =>
                  Sessions.send(s1, input("J1", "The print job ended.")).pipe(
                    Effect.provideContext(own),
                    Effect.orDie,
                  ),
                ),
              );
            }),
        });
        yield* Sessions.create({ id: s1, cwd: "/work/S1" }).pipe(
          Effect.andThen(Deferred.await(services)),
          Effect.provide(probe({ database, plugins: [reporter] })),
        );
        const { lines } = yield* resumed(database, [reply(text("Noted."))]);
        expect(lines).toStrictEqual([
          "input The print job ended.",
          "run-start",
          "resume",
          "Reply Noted.",
          "run-end Done",
        ]);
      }),
  );
});
