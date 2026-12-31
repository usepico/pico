import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { RewindApi } from "@usepico/rewind/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { AskApi } from "@usepico/ask/api";
import {
  answer,
  asUi,
  calls,
  I2,
  I3,
  kindsOf,
  nextRequest,
  openAsk,
  questions,
  readAll,
  reply,
  runEnds,
  S1,
  scriptedModels,
  started,
  tempDir,
  text,
  toolResults,
  until,
  userTexts,
} from "../test/ask.ts";

const askCall = (id = "call_1", asked: ReadonlyArray<unknown> = questions) =>
  calls("ask", { questions: asked } as never, id);

describe("the ask tool", () => {
  it.effect(
    "stores the questions as one entry, ends the run WaitingForUser after one model request, and tells the model the answer comes as the user's next message",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            const request = yield* answer(models, askCall());
            const entries = yield* until(S1, runEnds(1));
            return { request, entries };
          }),
        );
        const asks = seen.entries.filter(({ kind }) => kind === "pico/ask/ask");
        expect(asks).toHaveLength(1);
        expect(asks[0]?.key).toBe("0:call_1");
        expect(asks[0]?.data).toStrictEqual({ questions, replaced: false });
        expect(kindsOf(seen.entries).slice(-5)).toStrictEqual([
          "model-result",
          "pico/ask/ask",
          "wait-for-user",
          "tool-result",
          "run-end",
        ]);
        expect(seen.entries.at(-1)?.data).toStrictEqual({ _tag: "WaitingForUser" });
        expect(seen.entries.find(({ kind }) => kind === "wait-for-user")?.data).toStrictEqual({
          about: "Which model reviews commands?",
        });
        expect(toolResults(seen.entries)).toMatchObject([
          {
            call: "call_1",
            failed: false,
            text: "Asked. The answer comes as the user's next message.",
          },
        ]);
        const tool = seen.request.input.tools?.find(({ name }) => name === "ask");
        expect(
          Object.keys((tool?.input as { properties: object } | undefined)?.properties ?? {}),
        ).toStrictEqual(["questions"]);
        expect(models.seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("fails an empty questions with a text that names the field, and the run goes on", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started(S1, dir);
          yield* answer(models, askCall("call_1", []));
          const next = yield* nextRequest(models);
          yield* reply(next, text("ok"));
          return yield* until(S1, runEnds(1));
        }),
      );
      const [result] = toolResults(seen);
      expect(result).toMatchObject({
        failed: true,
        text: expect.stringContaining("questions is empty"),
      });
      expect(seen.at(-1)?.data).toStrictEqual({ _tag: "Done" });
      expect(kindsOf(seen)).not.toContain("pico/ask/ask");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "names the question or option at fault when a question or a label is blank or repeated",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const failures = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            const call = (asked: ReadonlyArray<unknown>) =>
              Effect.flip(
                Actions.call(AskApi.actions.ask, { session: S1, questions: asked as never }),
              ).pipe(Effect.map((failure) => String(failure.message)));
            return [
              yield* call([{ question: "A?" }, { question: "  " }]),
              yield* call([{ question: "A?", options: [{ label: "x" }, { label: "" }] }]),
              yield* call([{ question: "A?", options: [{ label: "x" }, { label: "x" }] }]),
            ];
          }),
        );
        expect(failures[0]).toContain("questions[1].question");
        expect(failures[1]).toContain("questions[0].options[1].label");
        expect(failures[2]).toContain('questions[0].options has the label "x" twice');
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers the same for a call repeated before its result was recorded, with one ask entry, and stores a new ask for a later call that reuses the id",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall());
            yield* until(S1, runEnds(1));
            const call = (id?: string) =>
              Actions.call(AskApi.actions.ask, {
                session: S1,
                questions: [{ question: "Again?" }],
                ...(id === undefined ? {} : { call: id }),
              });
            const entriesAfterFirst = (yield* readAll(S1)).filter(
              ({ kind }) => kind === "pico/ask/ask",
            ).length;
            // The tool result of call_1 is recorded, so this is a later call with the same id.
            const reused = yield* call("call_1");
            const afterReuse = (yield* readAll(S1)).filter(({ kind }) => kind === "pico/ask/ask");
            // Not recorded yet: a repeat of the cut-off call.
            const first = yield* call("call_9");
            const second = yield* call("call_9");
            const afterRepeat = (yield* readAll(S1)).filter(({ kind }) => kind === "pico/ask/ask");
            return { entriesAfterFirst, reused, afterReuse, first, second, afterRepeat };
          }),
        );
        expect(seen.entriesAfterFirst).toBe(1);
        expect(seen.afterReuse.map(({ key }) => key)).toStrictEqual(["0:call_1", "1:call_1"]);
        expect(seen.reused).toContain("replaced them");
        expect(seen.second).toBe(seen.first);
        expect(seen.afterRepeat.map(({ key }) => key)).toStrictEqual([
          "0:call_1",
          "1:call_1",
          "0:call_9",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "replaces the open ask with a newer one, says so in the tool's result, and the card's function sees only the newer",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall("call_1", [{ question: "First?" }]));
            yield* until(S1, runEnds(1));
            yield* Actions.call(LoopApi.actions.notify, {
              session: S1,
              id: I2,
              text: "[job] done",
            });
            const request = yield* nextRequest(models);
            yield* reply(request, askCall("call_2", [{ question: "Second?" }]));
            return yield* until(S1, runEnds(2));
          }),
        );
        const [first, second] = toolResults(seen);
        expect(first).toMatchObject({
          text: "Asked. The answer comes as the user's next message.",
        });
        expect(second).toMatchObject({
          text: expect.stringContaining(
            "The questions you asked earlier were still open, and these replaced them.",
          ),
        });
        const open = openAsk(seen);
        expect(open?.questions).toStrictEqual([{ question: "Second?" }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the ask open through a notice whose run ends Done, and still takes the answer",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall());
            yield* until(S1, runEnds(1));
            yield* Actions.call(LoopApi.actions.notify, {
              session: S1,
              id: I2,
              text: "[job] finished",
            });
            yield* answer(models, text("noted"));
            const entries = yield* until(S1, runEnds(2));
            const open = openAsk(entries);
            const sent = yield* Actions.call(AskApi.actions.answer, {
              session: S1,
              ask: open?.seq ?? (0 as never),
              answers: [{ pick: "The cheap one" }, null, null],
            });
            return { entries, open: open !== null, sent };
          }),
        );
        expect(seen.entries.at(-1)?.data).toStrictEqual({ _tag: "Done" });
        expect(seen.open).toBe(true);
        expect(seen.sent._tag).toBe("Sent");
      }).pipe(Effect.scoped),
  );
});

describe("the answer", () => {
  it.effect(
    "is one ordinary user message with the pick and its detail, the written text and (no answer) for a skipped question, and the model reads it as the last user message of its next request",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall());
            const entries = yield* until(S1, runEnds(1));
            const ask = openAsk(entries);
            const sent = yield* Actions.call(AskApi.actions.answer, {
              session: S1,
              ask: ask?.seq ?? (0 as never),
              answers: [
                { pick: "The cheap one", text: "refuse on timeout" },
                null,
                { text: "ask me\nagain" },
              ],
            });
            const request = yield* nextRequest(models);
            yield* reply(request, text("ok"));
            return { sent, request, after: yield* until(S1, runEnds(2)) };
          }),
        );
        expect(seen.sent._tag).toBe("Sent");
        const message = userTexts(seen.request.input).at(-1);
        expect(message).toBe(
          [
            "1. Which model reviews commands?",
            "→ The cheap one: About 2 s each",
            "  refuse on timeout",
            "2. Show refused commands in the conversation?",
            "→ (no answer)",
            "3. What should happen on a timeout?",
            "→ ask me",
            "  again",
          ].join("\n"),
        );
        const input = seen.after.find(
          ({ kind, key }) => kind === "input" && key !== I2 && key !== "01KDVDNAZ9GMVY4WD7SY5WWXHK",
        );
        expect(input?.data).toMatchObject({ from: "pico/ask", text: message });
        expect(openAsk(seen.after)).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("drops the numbering for one question", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const request = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started(S1, dir);
          yield* answer(models, askCall("call_1", [questions[0]]));
          const ask = openAsk(yield* until(S1, runEnds(1)));
          yield* Actions.call(AskApi.actions.answer, {
            session: S1,
            ask: ask?.seq ?? (0 as never),
            answers: [{ pick: "The session's" }],
          });
          return yield* nextRequest(models);
        }),
      );
      expect(userTexts(request.input).at(-1)).toBe(
        "Which model reviews commands?\n→ The session's",
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "writes one message when two windows answer at once, and the second gets Sent with the same seq",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall());
            const ask = openAsk(yield* until(S1, runEnds(1)));
            const input = {
              session: S1,
              ask: ask?.seq ?? (0 as never),
              answers: [{ pick: "Yes" } as never, null, null],
            };
            const both = yield* Effect.all(
              [
                Actions.call(AskApi.actions.answer, {
                  ...input,
                  answers: [{ pick: "The cheap one" }, null, null],
                }),
                Actions.call(AskApi.actions.answer, {
                  ...input,
                  answers: [{ pick: "The cheap one" }, null, null],
                }),
              ],
              { concurrency: "unbounded" },
            );
            const later = yield* Actions.call(AskApi.actions.answer, input);
            yield* answer(models, text("ok"));
            const entries = yield* until(S1, runEnds(2));
            return { both, later, inputs: entries.filter(({ kind }) => kind === "input").length };
          }),
        );
        expect(seen.both.map(({ _tag }) => _tag)).toStrictEqual(["Sent", "Sent"]);
        expect(seen.both[0]).toStrictEqual(seen.both[1]);
        expect(seen.later).toStrictEqual(seen.both[0]);
        expect(seen.inputs).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends a second answer after a rewind hid the first, and the model reads the second",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall());
            const ask = openAsk(yield* until(S1, runEnds(1)));
            const to = (pick: string) =>
              Actions.call(AskApi.actions.answer, {
                session: S1,
                ask: ask?.seq ?? (0 as never),
                answers: [{ pick }, null, null],
              });
            const first = yield* to("The cheap one");
            yield* answer(models, text("ok"));
            yield* until(S1, runEnds(2));
            yield* Actions.call(RewindApi.actions.to, {
              session: S1,
              input: first._tag === "Sent" ? first.seq : (0 as never),
            });
            const reopened = openAsk(yield* readAll(S1))?.seq === ask?.seq;
            const second = yield* to("The session's");
            const retry = yield* to("The session's");
            const request = yield* answer(models, text("fine"));
            yield* until(S1, runEnds(3));
            const entries = yield* readAll(S1);
            return {
              first,
              second,
              retry,
              reopened,
              request,
              closed: openAsk(entries) === null,
            };
          }),
        );
        expect(seen.reopened).toBe(true);
        expect(seen.second._tag).toBe("Sent");
        expect(seen.second).not.toStrictEqual(seen.first);
        expect(seen.retry).toStrictEqual(seen.second);
        expect(seen.closed).toBe(true);
        const read = userTexts(seen.request.input).join("\n");
        expect(read).toContain("→ The session's");
        expect(read).not.toContain("→ The cheap one");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is refused with a reason in words for an ask that was replaced, one the user went on from with a message, one a rewind hides, and an ask that does not exist, and writes nothing",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall("call_1", [{ question: "First?" }]));
            const first = openAsk(yield* until(S1, runEnds(1)));
            yield* Actions.call(LoopApi.actions.notify, {
              session: S1,
              id: I2,
              text: "[job] done",
            });
            yield* answer(models, askCall("call_2", [{ question: "Second?" }]));
            const second = openAsk(yield* until(S1, runEnds(2)));
            const answers = [{ text: "x" }];
            const to = (ask: number) =>
              Actions.call(AskApi.actions.answer, { session: S1, ask: ask as never, answers });
            const replaced = yield* to(first?.seq ?? 0);
            yield* Actions.call(LoopApi.actions.send, { session: S1, id: I3, text: "never mind" });
            yield* answer(models, text("fine"));
            yield* until(S1, runEnds(3));
            const movedOn = yield* to(second?.seq ?? 0);
            const rewound = yield* Actions.call(RewindApi.actions.to, {
              session: S1,
              input: (yield* readAll(S1)).find(({ kind }) => kind === "input")?.seq ?? (0 as never),
            });
            const hidden = yield* to(second?.seq ?? 0);
            const none = yield* to(9_999);
            const inputs = (yield* readAll(S1)).filter(({ kind }) => kind === "input").length;
            return { replaced, movedOn, rewound, hidden, none, inputs };
          }),
        );
        expect(seen.replaced).toStrictEqual({
          _tag: "Refused",
          reason: "replaced",
          message: "Newer questions replaced these.",
        });
        expect(seen.movedOn).toStrictEqual({
          _tag: "Refused",
          reason: "moved-on",
          message: "You went on with a message, so these questions are closed.",
        });
        expect(seen.hidden).toMatchObject({ _tag: "Refused", reason: "rewound" });
        expect(seen.none).toMatchObject({ _tag: "Refused", reason: "rewound" });
        expect(seen.inputs).toBe(3);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails for an answer that picks a label the question lacks, a wrong number of answers and an empty answer",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const failures = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started(S1, dir);
            yield* answer(models, askCall());
            const ask = openAsk(yield* until(S1, runEnds(1)));
            const seq = ask?.seq ?? (0 as never);
            const fails = (answers: ReadonlyArray<unknown>) =>
              Effect.map(
                Effect.flip(
                  Actions.call(AskApi.actions.answer, {
                    session: S1,
                    ask: seq,
                    answers: answers as never,
                  }),
                ),
                (failure) => String(failure.message),
              );
            return [
              yield* fails([{ pick: "Nope" }, null, null]),
              yield* fails([null]),
              yield* fails([null, { text: "  " }, {}]),
            ];
          }),
        );
        expect(failures[0]).toContain('answers[0].pick is "Nope"');
        expect(failures[1]).toContain("answers has 1 items for 3 questions");
        expect(failures[2]).toContain("Every answer is empty");
      }).pipe(Effect.scoped),
  );
});

describe("a repeated ask call after a restart", () => {
  // What pico leaves when it stops between the ask entry and the end of the tool call.
  const stored = Actions.call(TranscriptApi.actions.write, {
    session: S1,
    entries: [{ kind: "pico/ask/ask", key: "0:orphan", data: { questions, replaced: false } }],
  });
  const repeat = Actions.call(AskApi.actions.ask, {
    session: S1,
    questions: questions as never,
    call: "orphan",
  });
  const waits = (entries: ReadonlyArray<{ readonly kind: string }>) =>
    entries.filter(({ kind }) => kind === "wait-for-user").length;

  it.effect("waits for the user when its ask is still open, and stores nothing again", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started(S1, dir);
          yield* stored;
          const result = yield* repeat;
          return { result, entries: yield* readAll(S1) };
        }),
      );
      expect(seen.result).toBe("Asked. The answer comes as the user's next message.");
      expect(waits(seen.entries)).toBe(1);
      expect(seen.entries.filter(({ kind }) => kind === "pico/ask/ask")).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("does not wait when the user answered or wrote a message before it got there", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started(S1, dir);
          yield* stored;
          yield* Actions.call(LoopApi.actions.send, { session: S1, id: I2, text: "never mind" });
          const before = waits(yield* readAll(S1));
          const result = yield* repeat;
          return { result, before, after: waits(yield* readAll(S1)) };
        }),
      );
      expect(seen.result).toBe("Asked. The answer comes as the user's next message.");
      expect(seen.after).toBe(seen.before);
    }).pipe(Effect.scoped),
  );
});

describe("a later ask that reuses the id of an interrupted one", () => {
  it.effect("stores its own questions and is not taken for a repeat", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started(S1, dir);
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [{ kind: "pico/ask/ask", key: "0:X", data: { questions, replaced: false } }],
          });
          yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
          yield* Actions.call(LoopApi.actions.send, { session: S1, id: I2, text: "never mind" });
          const result = yield* Actions.call(AskApi.actions.ask, {
            session: S1,
            questions: [{ question: "Second?" }] as never,
            call: "X",
          });
          const entries = yield* readAll(S1);
          return { result, entries, open: openAsk(entries) };
        }),
      );
      expect(seen.entries.filter(({ kind }) => kind === "pico/ask/ask")).toHaveLength(2);
      expect(seen.open?.questions).toMatchObject([{ question: "Second?" }]);
    }).pipe(Effect.scoped),
  );
});

describe("pico restarting", () => {
  it.effect("keeps the question open, and the answer works after the restart", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started(S1, dir);
          yield* answer(models, askCall());
          yield* until(S1, runEnds(1));
        }),
        { dir },
      );
      const request = yield* asUi(
        models,
        Effect.gen(function* () {
          const ask = openAsk(yield* readAll(S1));
          yield* Actions.call(AskApi.actions.answer, {
            session: S1,
            ask: ask?.seq ?? (0 as never),
            answers: [{ pick: "Yes" }, null, null].map((a, at) =>
              at === 0 ? { pick: "The cheap one" } : a,
            ) as never,
          });
          return yield* nextRequest(models);
        }),
        { dir },
      );
      expect(userTexts(request.input).at(-1)).toContain("→ The cheap one: About 2 s each");
    }).pipe(Effect.scoped),
  );
});
