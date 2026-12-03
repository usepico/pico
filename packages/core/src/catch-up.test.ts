import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import {
  type Context,
  type Entry,
  Hooks,
  Plugin,
  type ProviderResult,
  type Seq,
  Sessions,
} from "@pico/plugin-api";
import { counting } from "../test/counting.ts";
import { input, sessionId } from "../test/fixtures.ts";
import { echo } from "../test/plugins.ts";
import { probe } from "../test/probe.ts";
import {
  call,
  error,
  linesOf,
  models,
  reply,
  runEnds,
  scripted,
  text,
  transcriptOnce,
} from "../test/scripted.ts";

const s1 = sessionId("S1");
const overflow = error({ _tag: "Overflow", message: "prompt is too long" });

const userTexts = (context: Context) =>
  context.messages.flatMap((message) =>
    message.role === "user"
      ? message.parts.flatMap((part) => (part.type === "text" ? [part.text] : []))
      : [],
  );

const shape = (context: Context) =>
  context.messages.map(
    (message) =>
      `${message.role} ${message.parts
        .map((part) =>
          part.type === "call"
            ? `${part.id}:${part.action}`
            : part.type === "text"
              ? part.text
              : "",
        )
        .join(" ")}`,
  );

const Compacting = Plugin.api("test/compacting", {});
const compacting = () => {
  const summaries = new Map<Seq, string>();
  return Plugin.define(Compacting, {
    setup: () =>
      Hooks.context({
        init: (context) => Effect.succeed(context),
        entry: (context, entry) =>
          Effect.sync(() => {
            if (entry.kind !== "model-result" || entry.data._tag !== "Error") return context;
            if (entry.data.error._tag !== "Overflow") return context;
            const summary = summaries.get(entry.seq) ?? `Summary: ${userTexts(context).join(" ")}`;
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
      }),
  });
};

const Folding = Plugin.api("test/folding", {});
const folding = Plugin.define(Folding, {
  setup: () =>
    Hooks.context({
      init: (context) => Effect.succeed(context),
      entry: (context, entry) =>
        Effect.succeed(
          entry.kind !== "run-end"
            ? context
            : {
                ...context,
                messages: context.messages.filter(
                  (message) =>
                    message.role === "user" ||
                    (message.role === "assistant" &&
                      message.parts.every((part) => part.type !== "call")),
                ),
              },
        ),
    }),
});

const midCall = Effect.all({ asked: Deferred.make<void>(), release: Deferred.make<void>() });
type MidCall = Effect.Success<typeof midCall>;

const replay = (evictEachCall: boolean) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    const counted = counting();
    const first = yield* midCall;
    const last = yield* midCall;
    const answer = (result: ProviderResult, during?: MidCall) =>
      Effect.gen(function* () {
        if (evictEachCall) yield* Sessions.evict([s1]);
        if (during !== undefined) {
          yield* Deferred.succeed(during.asked, undefined);
          yield* Deferred.await(during.release);
        }
        return result;
      });
    const signed = { type: "text" as const, text: "Both are back.", signature: "sig-1" };
    yield* provider.answer(
      answer(overflow, first),
      answer(error({ _tag: "Transient", message: "529 Overloaded", after: 0 })),
      answer(reply(call("c1", "echo_echo", { text: "lpstat" }))),
      answer(reply(signed), last),
      answer(reply(text("You're welcome."))),
    );
    const sendDuring = (during: MidCall, tag: string, body: string) =>
      Deferred.await(during.asked).pipe(
        Effect.andThen(Sessions.send(s1, input(tag, body))),
        Effect.andThen(Deferred.succeed(during.release, undefined)),
      );
    const entries = yield* Effect.gen(function* () {
      yield* Sessions.create({ id: s1, cwd: "/work/S1" });
      yield* Sessions.send(s1, input("N1", "Is the printer back?"));
      yield* sendDuring(first, "N2", "And the scanner?");
      yield* sendDuring(last, "N3", "Thanks.");
      return yield* transcriptOnce(s1, runEnds(2));
    }).pipe(
      Effect.provide(
        probe({
          plugins: [provider.plugin, models(), echo, compacting(), folding, counted.plugin],
        }),
      ),
    );
    return { entries, received: provider.received, counted };
  });

describe("a session cached across its model calls", () => {
  it.effect(
    "gives the provider on each call the Context a fresh load gives, through an input mid-call, retries, compaction and a fold at run-end",
    () =>
      Effect.gen(function* () {
        const cached = yield* replay(false);
        const fresh = yield* replay(true);
        expect(linesOf(cached.entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "input And the scanner?",
          "Error Overflow",
          "Error Transient",
          "Reply c1:echo_echo",
          'result c1 {"text":"lpstat"}',
          "input Thanks.",
          "Reply Both are back.",
          "run-end Done",
          "run-start",
          "Reply You're welcome.",
          "run-end Done",
        ]);
        expect(linesOf(fresh.entries)).toStrictEqual(linesOf(cached.entries));
        const summary = "user Summary: Is the printer back? And the scanner?";
        expect(cached.received.map(shape)).toStrictEqual([
          ["user Is the printer back?"],
          [summary],
          [summary],
          [summary, "assistant c1:echo_echo", 'result {"text":"lpstat"}'],
          [summary, "assistant Both are back.", "user Thanks."],
        ]);
        expect(cached.received).toStrictEqual(fresh.received);
        expect([cached.counted.inits.length, fresh.counted.inits.length]).toStrictEqual([1, 5]);
      }),
  );

  it.effect("applies each entry to each context.entry hook once in the one load", () =>
    Effect.gen(function* () {
      const { entries, counted } = yield* replay(false);
      expect(counted.inits).toStrictEqual([s1]);
      expect(counted.entries).toStrictEqual(entries.slice(0, -1).map(({ seq }) => seq));
    }),
  );
});

describe("a session evicted", () => {
  it.effect(
    "while its model call runs lets the call finish on the copy it holds, judging changed there, and the next call loads afresh",
    () =>
      Effect.gen(function* () {
        const provider = yield* scripted();
        const counted = counting();
        const during: Array<ReadonlyArray<unknown>> = [];
        yield* provider.answer(
          Effect.gen(function* () {
            yield* Sessions.evict([s1]);
            during.push(yield* Sessions.cached());
            return overflow;
          }),
          reply(text("Both are back.")),
        );
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          return yield* transcriptOnce(s1, runEnds(1));
        }).pipe(
          Effect.provide(
            probe({ plugins: [provider.plugin, models(), compacting(), counted.plugin] }),
          ),
        );
        expect(linesOf(entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Error Overflow",
          "Reply Both are back.",
          "run-end Done",
        ]);
        expect(during).toStrictEqual([[]]);
        expect(counted.inits).toStrictEqual([s1, s1]);
        expect(provider.received.map(shape)).toStrictEqual([
          ["user Is the printer back?"],
          ["user Summary: Is the printer back?"],
        ]);
      }),
  );

  it.effect(
    "by a context hook of its own, while it loads or catches up, still ends its run Done, and the next call loads afresh",
    () =>
      Effect.gen(function* () {
        const provider = yield* scripted();
        const counted = counting();
        const evicted = new Set<Seq>();
        const trigger = (entry: Entry) =>
          entry.kind === "input" ||
          (entry.kind === "model-result" &&
            entry.data._tag === "Reply" &&
            entry.data.content.some((part) => part.type === "call" && part.id === "c2"));
        const Evicting = Plugin.api("test/evicting", {});
        const evicting = Plugin.define(Evicting, {
          setup: () =>
            Hooks.context({
              init: (context) => Effect.succeed(context),
              entry: (context, entry) =>
                !trigger(entry) || evicted.has(entry.seq)
                  ? Effect.succeed(context)
                  : Effect.sync(() => evicted.add(entry.seq)).pipe(
                      Effect.andThen(Sessions.evict([context.session.id])),
                      Effect.as(context),
                    ),
            }),
        });
        yield* provider.answer(
          reply(call("c1", "echo_echo", { text: "lpstat" })),
          reply(call("c2", "echo_echo", { text: "lpq" })),
          reply(text("Both are back.")),
        );
        const { entries, cached } = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "Is the printer back?"));
          const entries = yield* transcriptOnce(s1, runEnds(1));
          return { entries, cached: yield* Sessions.cached() };
        }).pipe(
          Effect.provide(
            probe({ plugins: [provider.plugin, models(), echo, evicting, counted.plugin] }),
          ),
        );
        expect(linesOf(entries).at(-1)).toBe("run-end Done");
        expect(evicted.size).toBe(2);
        expect(counted.inits).toStrictEqual([s1, s1, s1]);
        expect(cached.map(({ id }) => id)).toStrictEqual([s1]);
      }),
  );
});

const interruptedCatchUp = (evictEachCall: boolean) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    const counted = counting();
    const stalled = yield* Deferred.make<void>();
    const Stalling = Plugin.api("test/stalling", {});
    const stalling = Plugin.define(Stalling, {
      setup: () =>
        Hooks.context({
          init: (context) => Effect.succeed(context),
          entry: (context, entry) =>
            Effect.gen(function* () {
              if (entry.kind !== "input" || entry.data.text !== "And the scanner?") return context;
              if (yield* Deferred.succeed(stalled, undefined)) return yield* Effect.never;
              return context;
            }),
        }),
    });
    const answer = (result: ProviderResult) =>
      Effect.as(evictEachCall ? Sessions.evict([s1]) : Effect.void, result);
    yield* provider.answer(answer(reply(text("Yes."))), answer(reply(text("Both are back."))));
    const entries = yield* Effect.gen(function* () {
      yield* Sessions.create({ id: s1, cwd: "/work/S1" });
      yield* Sessions.send(s1, input("N1", "Is the printer back?"));
      yield* transcriptOnce(s1, runEnds(1));
      yield* Sessions.send(s1, input("N2", "And the scanner?"));
      yield* Deferred.await(stalled);
      yield* Sessions.interrupt(s1);
      yield* Sessions.send(s1, input("N3", "Thanks."));
      return yield* transcriptOnce(s1, runEnds(3));
    }).pipe(
      Effect.provide(probe({ plugins: [provider.plugin, models(), stalling, counted.plugin] })),
    );
    return { entries, received: provider.received, counted };
  });

describe("a catch-up interrupted while its hooks run", () => {
  it.effect(
    "applies that batch again at the next model call, giving the Context a fresh load gives",
    () =>
      Effect.gen(function* () {
        const cached = yield* interruptedCatchUp(false);
        const fresh = yield* interruptedCatchUp(true);
        expect(linesOf(cached.entries)).toStrictEqual([
          "input Is the printer back?",
          "run-start",
          "Reply Yes.",
          "run-end Done",
          "input And the scanner?",
          "run-start",
          "run-end Interrupted",
          "input Thanks.",
          "run-start",
          "Reply Both are back.",
          "run-end Done",
        ]);
        const [, , , runEnd, n2] = cached.entries;
        expect(cached.counted.entries.filter((seq) => seq === n2?.seq)).toHaveLength(2);
        expect(cached.counted.entries.filter((seq) => seq === runEnd?.seq)).toHaveLength(2);
        expect(cached.counted.inits).toStrictEqual([s1]);
        expect(cached.received[1]).toStrictEqual(fresh.received[1]);
        expect(cached.received[1]?.messages.map((message) => message.seq)).toStrictEqual(
          [0, 2, 4, 7].map((at) => cached.entries[at]?.seq),
        );
      }),
  );
});

describe("a run closed while its catch-up runs a hook", () => {
  it.effect(
    "never moves the cached Context back when that catch-up ends after a later run, so the next model call applies none of the later run's entries again",
    () =>
      Effect.gen(function* () {
        const provider = yield* scripted();
        const counted = counting();
        const paused = yield* Deferred.make<void>();
        const resume = yield* Deferred.make<void>();
        const Pausing = Plugin.api("test/pausing", {});
        const pausing = Plugin.define(Pausing, {
          setup: () =>
            Hooks.context({
              init: (context) => Effect.succeed(context),
              entry: (context, entry) =>
                Effect.gen(function* () {
                  if (entry.kind !== "model-result") return context;
                  if (yield* Deferred.isDone(paused)) return context;
                  yield* Sessions.interrupt(context.session.id);
                  yield* Deferred.succeed(paused, undefined);
                  yield* Deferred.await(resume);
                  return context;
                }),
            }),
        });
        yield* provider.answer(
          reply(text("First.")),
          reply(text("Second.")),
          reply(text("Third.")),
        );
        const entries = yield* Effect.gen(function* () {
          yield* Sessions.create({ id: s1, cwd: "/work/S1" });
          yield* Sessions.send(s1, input("N1", "One."));
          yield* Deferred.await(paused);
          yield* Sessions.send(s1, input("N2", "Two."));
          yield* transcriptOnce(s1, runEnds(2));
          yield* Deferred.succeed(resume, undefined);
          yield* Effect.repeat(Effect.yieldNow, { times: 50 });
          yield* Sessions.send(s1, input("N3", "Three."));
          return yield* transcriptOnce(s1, runEnds(3));
        }).pipe(
          Effect.provide(probe({ plugins: [provider.plugin, models(), pausing, counted.plugin] })),
        );
        expect(linesOf(entries)).toStrictEqual([
          "input One.",
          "run-start",
          "Reply First.",
          "run-end Interrupted",
          "input Two.",
          "run-start",
          "Reply Second.",
          "run-end Done",
          "input Three.",
          "run-start",
          "Reply Third.",
          "run-end Done",
        ]);
        const later = entries.slice(4, 8).map(({ seq }) => seq);
        expect(counted.entries.filter((seq) => later.includes(seq))).toStrictEqual(later);
      }),
  );
});
