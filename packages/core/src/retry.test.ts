import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import type * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import {
  type Context,
  type ContextHook,
  Hooks,
  type ModelError,
  Plugin,
  type ProviderResult,
  Seq,
  Sessions,
} from "@pico/plugin-api";
import { input, sentBy, sessionId, tempFile } from "../test/fixtures.ts";
import { probe } from "../test/probe.ts";
import {
  call,
  error,
  linesOf,
  model,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";
import { echo } from "../test/plugins.ts";

const s1 = sessionId("S1");

const transient = (after?: number) =>
  error({
    _tag: "Transient",
    message: "429 Too Many Requests",
    ...(after === undefined ? {} : { after }),
  });

type React = (context: Context, error: ModelError) => Context;

const onError = (react: React): ContextHook => ({
  init: (context) => Effect.succeed(context),
  entry: (context, entry) =>
    Effect.succeed(
      entry.kind === "model-result" && entry.data._tag === "Error"
        ? react(context, entry.data.error)
        : context,
    ),
});

const Reacting = Plugin.api("test/reacting", {});
const reacting = (react: React) =>
  Plugin.define(Reacting, { setup: () => Hooks.context(onError(react)) });

const session = (
  answers: ReadonlyArray<ProviderResult>,
  plugins: Parameters<typeof probe>[0]["plugins"] = [],
) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    yield* provider.answer(...answers);
    return {
      provider,
      layer: probe({ plugins: [provider.plugin, models(), echo, ...(plugins ?? [])] }),
    };
  });

const start = Effect.gen(function* () {
  yield* Sessions.create({ id: s1, cwd: "/work/S1" });
  yield* Sessions.send(s1, input("N1", "Is the printer back?"));
});

const settle = Effect.repeat(Effect.yieldNow, { times: 50 });

const sendDuringFirstCall = (
  provider: Effect.Success<ReturnType<typeof scripted>>,
  ...answers: ReadonlyArray<ProviderResult>
) =>
  Effect.gen(function* () {
    yield* start;
    yield* Effect.yieldNow.pipe(
      Effect.andThen(Effect.sync(() => provider.received.length)),
      Effect.repeat({ until: (calls) => calls > 0, times: 1000 }),
    );
    yield* Sessions.send(s1, input("N2", "And the scanner?"));
    yield* provider.answer(...answers);
  });

describe("an Error whose apply changed the request", () => {
  it.effect("retries at once with the changed Context, even when it is Transient", () =>
    Effect.gen(function* () {
      const fallback = { provider: "scripted", model: "fallback-1" };
      const summary = {
        role: "user" as const,
        seq: Seq.make(0),
        parts: [text("Summary: printer.")],
      };
      const { provider, layer } = yield* session(
        [
          error({ _tag: "Overflow", message: "prompt is too long" }),
          transient(60_000),
          reply(text("Yes.")),
        ],
        [
          reacting((context, failure) =>
            failure._tag === "Transient"
              ? { ...context, model: fallback }
              : {
                  ...context,
                  messages: [{ ...summary, seq: context.messages[0]?.seq ?? summary.seq }],
                },
          ),
        ],
      );
      const entries = yield* Effect.andThen(start, transcriptOnce(s1, runEnds(1))).pipe(
        Effect.provide(layer),
      );
      expect(linesOf(entries)).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "Error Overflow",
        "Error Transient",
        "Reply Yes.",
        "run-end Done",
      ]);
      const n1 = entries[0]?.seq;
      expect(provider.received.map((context) => [context.model, context.messages])).toStrictEqual([
        [model, [{ role: "user", seq: n1, parts: [text("Is the printer back?")] }]],
        [model, [{ ...summary, seq: n1 }]],
        [fallback, [{ ...summary, seq: n1 }]],
      ]);
    }),
  );

  it.effect("still stops at the stall cap", () =>
    Effect.gen(function* () {
      const overflow = error({ _tag: "Overflow", message: "prompt is too long" });
      const { provider, layer } = yield* session(Array(6).fill(overflow), [
        reacting((context) => ({ ...context, messages: [...context.messages] })),
      ]);
      const entries = yield* Effect.andThen(start, transcriptOnce(s1, runEnds(1))).pipe(
        Effect.provide(layer),
      );
      expect(linesOf(entries).slice(2)).toStrictEqual([
        ...Array(5).fill("Error Overflow"),
        "run-end Failed: no progress after 5 attempts",
      ]);
      expect(provider.received).toHaveLength(5);
    }),
  );

  it.effect(
    "counts only model, system, actions and messages, so a state change alone ends the run",
    () =>
      Effect.gen(function* () {
        const { provider, layer } = yield* session(
          [error({ _tag: "Overflow", message: "prompt is too long" })],
          [
            reacting((context) => ({
              ...context,
              state: { ...context.state, "test/reacting": 1 },
            })),
          ],
        );
        const entries = yield* Effect.andThen(start, transcriptOnce(s1, runEnds(1))).pipe(
          Effect.provide(layer),
        );
        expect(linesOf(entries).slice(2)).toStrictEqual([
          "Error Overflow",
          "run-end Failed: prompt is too long",
        ]);
        expect(provider.received).toHaveLength(1);
      }),
  );

  it.effect(
    "sees the inputs that arrived during the call, so a summary written once keeps them",
    () =>
      Effect.gen(function* () {
        const summaries = new Map<Seq, string>();
        const userText = (context: Context) =>
          context.messages.flatMap((message) =>
            message.role === "user"
              ? message.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
              : [],
          );
        const compacting: ContextHook = {
          init: (context) => Effect.succeed(context),
          entry: (context, entry) =>
            Effect.sync(() => {
              if (entry.kind !== "model-result" || entry.data._tag !== "Error") return context;
              const summary = summaries.get(entry.seq) ?? `Summary: ${userText(context).join(" ")}`;
              summaries.set(entry.seq, summary);
              return {
                ...context,
                messages: [
                  {
                    role: "user",
                    seq: context.messages[0]?.seq ?? entry.seq,
                    parts: [text(summary)],
                  },
                ],
              };
            }),
        };
        const { provider, layer } = yield* session(
          [],
          [Plugin.define(Reacting, { setup: () => Hooks.context(compacting) })],
        );
        const entries = yield* Effect.andThen(
          sendDuringFirstCall(
            provider,
            error({ _tag: "Overflow", message: "prompt is too long" }),
            reply(text("Both are back.")),
          ),
          transcriptOnce(s1, runEnds(1)),
        ).pipe(Effect.provide(layer));
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "input And the scanner?",
          "Error Overflow",
          "Reply Both are back.",
          "run-end Done",
        ]);
        expect(provider.received[1]?.messages).toStrictEqual([
          {
            role: "user",
            seq: entries[0]?.seq,
            parts: [text("Summary: Is the printer back? And the scanner?")],
          },
        ]);
      }),
  );
});

const callsAfter = (
  provider: Effect.Success<ReturnType<typeof scripted>>,
  steps: ReadonlyArray<Duration.Input>,
) =>
  Effect.forEach(steps, (step) =>
    TestClock.adjust(step).pipe(
      Effect.andThen(settle),
      Effect.andThen(Effect.sync(() => provider.received.length)),
    ),
  );

describe("a Transient Error", () => {
  it.effect("retries after its after, in milliseconds", () =>
    Effect.gen(function* () {
      const { provider, layer } = yield* session([transient(1500), reply(text("Yes."))]);
      const calls = yield* Effect.andThen(
        Effect.andThen(start, settle),
        callsAfter(provider, ["1499 millis", "1 milli"]),
      ).pipe(Effect.provide(layer));
      expect(calls).toStrictEqual([1, 2]);
    }),
  );

  it.effect(
    "without after retries after 2 seconds, doubling with each Error since the last progress",
    () =>
      Effect.gen(function* () {
        const { provider, layer } = yield* session([
          transient(),
          reply(call("c1", "echo_echo", { text: "lpstat" })),
          transient(),
          transient(),
          transient(),
          reply(text("Yes.")),
        ]);
        const { calls, entries } = yield* Effect.gen(function* () {
          yield* start;
          yield* settle;
          const calls = yield* callsAfter(provider, [
            "1999 millis",
            "1 milli",
            "1999 millis",
            "1 milli",
            "3999 millis",
            "1 milli",
            "7999 millis",
            "1 milli",
          ]);
          return { calls, entries: yield* transcriptOnce(s1, runEnds(1)) };
        }).pipe(Effect.provide(layer));
        expect(calls).toStrictEqual([1, 3, 3, 4, 4, 5, 5, 6]);
        expect(linesOf(entries).at(-1)).toBe("run-end Done");
      }),
  );
});

describe("the stall cap", () => {
  it.effect(
    "ends the run Failed at the fifth Error since the last progress, without a fifth wait",
    () =>
      Effect.gen(function* () {
        const { provider, layer } = yield* session(Array(6).fill(transient()));
        const entries = yield* Effect.gen(function* () {
          yield* start;
          yield* settle;
          yield* callsAfter(provider, ["2 seconds", "4 seconds", "8 seconds", "16 seconds"]);
          return yield* transcriptOnce(s1, runEnds(1));
        }).pipe(Effect.provide(layer));
        expect(linesOf(entries).slice(2)).toStrictEqual([
          ...Array(5).fill("Error Transient"),
          "run-end Failed: no progress after 5 attempts",
        ]);
      }),
  );

  it.effect("counts Errors since the last Reply or action-result", () =>
    Effect.gen(function* () {
      const { layer } = yield* session([
        ...Array(4).fill(transient(0)),
        reply(call("c1", "echo_echo", { text: "lpstat" })),
        ...Array(4).fill(transient(0)),
        reply(text("Yes.")),
      ]);
      const entries = yield* Effect.andThen(start, transcriptOnce(s1, runEnds(1))).pipe(
        Effect.provide(layer),
      );
      expect(linesOf(entries).at(-1)).toBe("run-end Done");
      expect(linesOf(entries).filter((line) => line === "Error Transient")).toHaveLength(8);
    }),
  );

  it.effect("starts fresh at each run, so a session that stalled once still retries", () =>
    Effect.gen(function* () {
      const { layer } = yield* session([
        ...Array(5).fill(transient(0)),
        transient(0),
        reply(text("Yes.")),
      ]);
      const entries = yield* Effect.gen(function* () {
        yield* start;
        yield* transcriptOnce(s1, runEnds(1));
        yield* Sessions.send(s1, input("N2", "Try again."));
        return yield* transcriptOnce(s1, runEnds(2));
      }).pipe(Effect.provide(layer));
      expect(linesOf(entries).slice(-5)).toStrictEqual([
        "input Try again.",
        "run-start",
        "Error Transient",
        "Reply Yes.",
        "run-end Done",
      ]);
    }),
  );
});

const userTexts = (context: Context) =>
  context.messages.flatMap((message) =>
    message.role === "user"
      ? message.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
      : [],
  );

const inputRightAfterFirstResult = (database: string, late: ReturnType<typeof input>) => {
  const raw = new Database(database);
  raw.run(
    `CREATE TRIGGER input_right_after_first_result AFTER INSERT ON entries
     WHEN NEW.kind = 'model-result'
       AND NOT EXISTS (SELECT 1 FROM entries WHERE kind = 'input' AND json_extract(data, '$.id') = '${late.id}')
     BEGIN
       INSERT INTO entries (session_id, kind, data, created_at) VALUES (NEW.session_id, 'input',
         json_object('id', '${late.id}', 'from', '${sentBy}', 'text', '${late.text}'), NEW.created_at);
     END`,
  );
  raw.close();
};

describe("an Error that is neither changed nor Transient", () => {
  it.effect("ends the run Failed with its message", () =>
    Effect.gen(function* () {
      const { layer } = yield* session([
        error({ _tag: "Rejected", message: "invalid x-api-key", status: 401 }),
      ]);
      const entries = yield* Effect.andThen(start, transcriptOnce(s1, runEnds(1))).pipe(
        Effect.provide(layer),
      );
      expect(linesOf(entries).slice(2)).toStrictEqual([
        "Error Rejected",
        "run-end Failed: invalid x-api-key",
      ]);
    }),
  );

  it.effect("ends the run Failed though an input arrived during the call, which runs next", () =>
    Effect.gen(function* () {
      const { provider, layer } = yield* session([]);
      const entries = yield* Effect.andThen(
        sendDuringFirstCall(
          provider,
          error({ _tag: "Rejected", message: "invalid x-api-key", status: 401 }),
          reply(text("Both are back.")),
        ),
        transcriptOnce(s1, runEnds(2)),
      ).pipe(Effect.provide(layer));
      expect(linesOf(entries)).toStrictEqual([
        "input Is the printer back?",
        "run-start",
        "input And the scanner?",
        "Error Rejected",
        "run-end Failed: invalid x-api-key",
        "run-start",
        "Reply Both are back.",
        "run-end Done",
      ]);
    }),
  );

  it.effect(
    "ends the run Failed though an input landed right after its result, which runs next",
    () =>
      Effect.gen(function* () {
        const database = yield* tempFile;
        const provider = yield* scripted();
        yield* provider.answer(
          error({ _tag: "Overflow", message: "prompt is too long" }),
          reply(text("Both are back.")),
        );
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          inputRightAfterFirstResult(database, input("N2", "And the scanner?"));
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          return yield* transcriptOnce(s1, runEnds(2));
        }).pipe(Effect.provide(probe({ database, plugins: [provider.plugin, models()] })));
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Error Overflow",
          "input And the scanner?",
          "run-end Failed: prompt is too long",
          "run-start",
          "Reply Both are back.",
          "run-end Done",
        ]);
        expect(provider.received.map(userTexts)).toStrictEqual([
          ["Is the printer back?"],
          ["Is the printer back?", "And the scanner?"],
        ]);
      }),
  );
});
