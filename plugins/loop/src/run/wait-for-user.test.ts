import { describe, expect, it } from "@effect/vitest";
import { Seq } from "@usepico/transcript/api";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Actions, Hooks } from "@usepico/kernel-api";
import { transcript } from "@usepico/transcript";
import { InputId, LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import {
  answer,
  asUi,
  I2,
  I3,
  nextRequest,
  readAll,
  replyWith,
  runEnds,
  S1,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
  user,
} from "../../test/loop.ts";

const I4 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QV");
const I5 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QW");

const { interrupt, notify, send } = LoopApi.actions;
const waitForUser = LoopApi.actions["wait-for-user"];
const toolCall = LoopApi.hooks["tool-call"];
const resumeToolCall = LoopApi.hooks["resume-tool-call"];

const callOf = (id: string, name: string, input: Record<string, boolean | string> = {}) =>
  ({ type: "call", id: ToolCallId.make(id), name: ToolName.make(name), input }) as const;

const answerWith = (value: typeof toolCall.value.Type, said: string) => ({
  ...value,
  result: { failed: false, text: said },
});

// asker waits for the user, look does not, login waits only when its input says it must, and hang
// waits and never returns.
const tools = () =>
  Hooks.on(
    toolCall,
    (value) =>
      Effect.gen(function* () {
        switch (value.call.name) {
          case "asker":
            yield* Actions.call(waitForUser, { session: value.session });
            return answerWith(value, "Asked.");
          case "login": {
            const needed = (value.call.input as { needed: boolean }).needed;
            if (needed) yield* Actions.call(waitForUser, { session: value.session });
            return answerWith(value, needed ? "Log in at the page." : "Already logged in.");
          }
          case "asks": {
            const { about } = value.call.input as { about?: string };
            yield* Actions.call(waitForUser, {
              session: value.session,
              ...(about === undefined ? {} : { about }),
            });
            return answerWith(value, "Asked.");
          }
          case "hang":
            yield* Actions.call(waitForUser, { session: value.session });
            return yield* Effect.never;
          default:
            return answerWith(value, "Looked.");
        }
      }),
    { stage: "extend" },
  );

const ends = (entries: ReadonlyArray<{ readonly kind: string; readonly data: unknown }>) =>
  entries.filter(({ kind }) => kind === "run-end").map(({ data }) => data);
const kinds = (entries: ReadonlyArray<{ readonly kind: string }>) =>
  entries.map(({ kind }) => kind);

describe("pico/loop/wait-for-user", () => {
  it.effect(
    "ends the run WaitingForUser after the other calls of the reply have results, with one model request",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, replyWith([callOf("c1", "asker"), callOf("c2", "look")]));
            const entries = yield* until(S1, runEnds(1));
            return { entries, requests: models.seen.length };
          }),
          { more: tools },
        );
        expect(kinds(seen.entries).slice(2)).toStrictEqual([
          "run-start",
          "model-result",
          "wait-for-user",
          "tool-result",
          "tool-result",
          "run-end",
        ]);
        expect(
          seen.entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data),
        ).toMatchObject([
          { call: "c1", text: "Asked." },
          { call: "c2", text: "Looked." },
        ]);
        expect(seen.entries.at(-1)?.data).toStrictEqual({ _tag: "WaitingForUser" });
        expect(seen.requests).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lets the next send read the work of the run: the request holds the results and Asked., and no entry of the wait",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const reply = replyWith([callOf("c1", "look"), callOf("c2", "asker")]);
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, reply);
            yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I2, text: "cheap one" });
            const next = yield* answer(models, text("ok"));
            yield* until(S1, runEnds(2));
            return next.input.messages;
          }),
          { more: tools },
        );
        expect(seen).toStrictEqual([
          user("打印机打印不了"),
          { role: "assistant", model: reply.model, parts: reply.content },
          { role: "result", call: "c1", failed: false, parts: [{ type: "text", text: "Looked." }] },
          { role: "result", call: "c2", failed: false, parts: [{ type: "text", text: "Asked." }] },
          user("cheap one"),
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "goes on and ends Done when the tool did not call it for this input, and ends WaitingForUser for an input the same tool waits on",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, replyWith([callOf("c1", "login", { needed: false })]));
            yield* answer(models, text("Logged in already."));
            yield* until(S1, runEnds(1));
            yield* Actions.call(send, { session: S1, id: I2, text: "log out and in" });
            yield* answer(models, replyWith([callOf("c2", "login", { needed: true })]));
            return yield* until(S1, runEnds(2));
          }),
          { more: tools },
        );
        expect(ends(entries)).toStrictEqual([{ _tag: "Done" }, { _tag: "WaitingForUser" }]);
        expect(kinds(entries).filter((kind) => kind === "wait-for-user")).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends WaitingForUser, not Done, when the wait is written between the decision to end Done and its write",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        let late = false;
        const racing: typeof transcript = {
          ...transcript,
          setup: () =>
            Effect.map(transcript.setup(), (handlers) => ({
              ...handlers,
              write: {
                run: (write, call) =>
                  Effect.gen(function* () {
                    if (!late && write.entries.some(({ kind }) => kind === "run-end")) {
                      late = true;
                      yield* handlers.write.run(
                        { session: S1, entries: [{ kind: "wait-for-user", data: {} }] },
                        call,
                      );
                    }
                    return yield* handlers.write.run(write, call);
                  }),
              },
            })),
        };
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("Nothing to ask."));
            return yield* until(S1, runEnds(1));
          }),
          { transcript: racing },
        );
        expect(ends(entries)).toStrictEqual([{ _tag: "WaitingForUser" }]);
        expect(models.seen).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("answers Idle and writes nothing when no run is open", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, text("done"));
          const before = yield* until(S1, runEnds(1));
          const idle = yield* Actions.call(waitForUser, { session: S1 });
          return { idle, before, after: yield* readAll(S1) };
        }),
      );
      expect(seen.idle).toStrictEqual({ _tag: "Idle" });
      expect(seen.after).toStrictEqual(seen.before);
    }).pipe(Effect.scoped),
  );

  it.effect("answers Idle when the session is gone by the time the wait is written", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const gone: typeof transcript = {
        ...transcript,
        setup: () =>
          Effect.map(transcript.setup(), (handlers) => ({
            ...handlers,
            write: {
              run: (write, call) =>
                write.entries.some(({ kind }) => kind === "wait-for-user")
                  ? Effect.succeed({ _tag: "NoSession" } as const)
                  : handlers.write.run(write, call),
            },
          })),
      };
      const called = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* nextRequest(models);
          return yield* Actions.call(waitForUser, { session: S1 });
        }),
        { transcript: gone },
      );
      expect(called).toStrictEqual({ _tag: "Idle" });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "takes effect once the calls of the reply have results when it is called while the model is answering, and ends a reply without calls too",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            const request = yield* nextRequest(models);
            const called = yield* Actions.call(waitForUser, { session: S1 });
            yield* Deferred.succeed(request.answer, replyWith([callOf("c1", "look")]));
            const entries = yield* until(S1, runEnds(1));
            return { called, entries, requests: models.seen.length };
          }),
          { more: tools },
        );
        expect(seen.called).toStrictEqual({ _tag: "WaitingForUser" });
        expect(kinds(seen.entries).slice(3)).toStrictEqual([
          "wait-for-user",
          "model-result",
          "tool-result",
          "run-end",
        ]);
        expect(ends(seen.entries)).toStrictEqual([{ _tag: "WaitingForUser" }]);
        expect(seen.requests).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect("ends the run Interrupted when it is interrupted after the call", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const entries = yield* asUi(
        models,
        Effect.gen(function* () {
          yield* started;
          yield* answer(models, replyWith([callOf("c1", "hang")]));
          yield* until(S1, (all) => kinds(all).includes("wait-for-user"));
          yield* Actions.call(interrupt, { session: S1 });
          return yield* readAll(S1);
        }),
        { more: tools },
      );
      expect(ends(entries)).toStrictEqual([{ _tag: "Interrupted" }]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "starts a run for a notice that came in, reads it, and starts another for the next send",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, replyWith([callOf("c1", "asker")]));
            yield* until(S1, runEnds(1));
            yield* Actions.call(notify, {
              session: S1,
              id: I2,
              text: "job done",
              start: Seq.make(0),
            });
            const noticed = yield* answer(models, text("noted"));
            yield* until(S1, runEnds(2));
            yield* Actions.call(send, { session: S1, id: I3, text: "cheap one" });
            yield* answer(models, text("ok"));
            const entries = yield* until(S1, runEnds(3));
            return { noticed: noticed.input.messages, entries };
          }),
          { more: tools },
        );
        expect(seen.noticed.at(-1)).toStrictEqual(user("[from test/ui]\njob done"));
        expect(ends(seen.entries)).toStrictEqual([
          { _tag: "WaitingForUser" },
          { _tag: "Done" },
          { _tag: "Done" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "writes the run-end and a run-start in one write when an input came in during the run",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            const request = yield* nextRequest(models);
            yield* Actions.call(send, { session: S1, id: I2, text: "cheap one" });
            yield* Deferred.succeed(request.answer, replyWith([callOf("c1", "asker")]));
            yield* answer(models, text("ok"));
            return yield* until(S1, runEnds(2));
          }),
          { more: tools },
        );
        const at = entries.findIndex(({ kind }) => kind === "run-end");
        expect(entries[at]?.data).toStrictEqual({ _tag: "WaitingForUser" });
        expect(entries[at + 1]?.kind).toBe("run-start");
        expect(ends(entries)).toStrictEqual([{ _tag: "WaitingForUser" }, { _tag: "Done" }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps what the user has to decide in the entry as one trimmed line of at most 200 characters, cut between characters, and writes none for a call without it or a blank one",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const abouts = [
          "  Publish 2026.1231.1\r\n  to npm?\n",
          `${"x".repeat(198)}\n😀😀`,
          "\n \n",
          undefined,
        ] as const;
        const inputs = [I2, I3, I4, I5];
        const entries = yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            for (const [at, about] of abouts.entries()) {
              if (at > 0)
                yield* Actions.call(send, {
                  session: S1,
                  id: inputs[at - 1] ?? I2,
                  text: "go on",
                });
              yield* answer(
                models,
                replyWith([callOf(`c${at}`, "asks", about === undefined ? {} : { about })]),
              );
              yield* until(S1, runEnds(at + 1));
            }
            return yield* readAll(S1);
          }),
          { more: tools },
        );
        expect(
          entries
            .filter(({ kind }) => kind === "wait-for-user")
            .map(({ data }) => (data as { about?: string }).about),
        ).toStrictEqual(["Publish 2026.1231.1 to npm?", "x".repeat(198), undefined, undefined]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends WaitingForUser after a restart between the call and the tool's result, asks the model nothing, and lets resume-tool-call answer the call",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models1 = yield* scriptedModels;
        yield* asUi(
          models1,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models1, replyWith([callOf("c1", "hang")]));
            yield* until(S1, (all) => kinds(all).includes("wait-for-user"));
          }),
          { dir, more: tools },
        );
        const models = yield* scriptedModels;
        const entries = yield* asUi(models, until(S1, runEnds(1)), {
          dir,
          more: () =>
            Hooks.on(
              resumeToolCall,
              (value) => Effect.succeed(answerWith(value, "Answered after the restart.")),
              { stage: "extend" },
            ),
        });
        expect(
          entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data),
        ).toMatchObject([{ call: "c1", text: "Answered after the restart." }]);
        expect(ends(entries)).toStrictEqual([{ _tag: "WaitingForUser" }]);
        expect(models.seen).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
