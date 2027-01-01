import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { fable, nextRequest, reply, text } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  asTitles,
  client,
  completionsOf,
  lastSeq,
  made,
  rewind,
  rewindAfter,
  run,
  S1,
  scriptedModels,
  settle,
  storedTitles,
} from "../test/titles.ts";
import { warningsInto } from "@usepico/kernel/testing";

const asked = (request: { readonly input: { readonly messages: ReadonlyArray<unknown> } }) =>
  JSON.stringify(request.input.messages);

const pausing = (gate: Deferred.Deferred<void>, armed: { on: boolean }): typeof transcript => ({
  ...transcript,
  setup: () =>
    Effect.map(transcript.setup(), (handlers) => ({
      ...handlers,
      read: {
        run: (request, call) =>
          armed.on && request.where?.field === "kind" && request.where.values.includes("input")
            ? Effect.suspend(() => {
                armed.on = false;
                return Effect.tap(handlers.read.run(request, call), () => Deferred.await(gate));
              })
            : handlers.read.run(request, call),
      },
    })),
});

describe("which exchange of a session is titled", () => {
  it.effect(
    "does not take the text before a tool call for the final message when the last reply of the run has none",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            yield* run(S1, ["Let me check the log", null]);
            yield* settle;
            expect(models.seen).toHaveLength(0);
            yield* run(S1, ["The pool is full"]);
            const sent = asked(yield* nextRequest(models));
            expect(sent).toContain("The pool is full");
            expect(sent).not.toContain("Let me check the log");
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "takes a rewound first input and the runs it hid as gone, and titles from the input that came after",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            const first = yield* lastSeq(S1);
            yield* run(S1, [null]);
            yield* rewind(S1, first);
            yield* client(S1, "Why is the pool full?");
            yield* run(S1, ["Too many open connections"]);
            const sent = asked(yield* nextRequest(models));
            expect(sent).toContain("Why is the pool full?");
            expect(sent).toContain("Too many open connections");
            expect(sent).not.toContain("Why does login time out?");
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "titles from the first input again when the conversation went back to the version that holds it",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            const first = yield* lastSeq(S1);
            yield* run(S1, [null]);
            const end = yield* lastSeq(S1);
            yield* rewind(S1, first);
            yield* client(S1, "Why is the pool full?");
            yield* rewindAfter(S1, end);
            yield* run(S1, ["Too many open connections"]);
            const sent = asked(yield* nextRequest(models));
            expect(sent).toContain("Why does login time out?");
            expect(sent).toContain("Too many open connections");
            expect(sent).not.toContain("Why is the pool full?");
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("takes a run that a rewind of a later input hid as gone, though it ended Done", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* Effect.provide(
        asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            const started = yield* lastSeq(S1);
            const written = yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [
                { kind: "run-start", data: {} },
                {
                  kind: "model-result",
                  data: {
                    _tag: "Reply",
                    model: fable,
                    content: [{ type: "text", text: "Let me look" }],
                    stop: "end",
                    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
                    seen: started,
                  },
                },
                {
                  kind: "input",
                  key: "01KDVDNC000000000000000096",
                  data: { from: "pico/server", text: "And the retries?" },
                },
                { kind: "run-end", data: { _tag: "Done" } },
              ],
            });
            const joined = written._tag === "Written" ? written.seqs[2] : undefined;
            const first = yield* nextRequest(models);
            expect(asked(first)).toContain("Let me look");
            yield* Deferred.fail(first.answer, ActionFailed.failed("no credentials"));
            yield* settle;
            yield* rewind(S1, joined as typeof started);
            yield* run(S1, ["The pool is full"]);
            const sent = asked(yield* nextRequest(models));
            expect(sent).toContain("The pool is full");
            expect(sent).not.toContain("Let me look");
          }),
        ),
        warningsInto([]),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("stores nothing when the first input is rewound while the request is open", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* client(S1, "Why does login time out?");
          const first = yield* lastSeq(S1);
          yield* run(S1, ["The pool is full"]);
          const request = yield* nextRequest(models);
          yield* rewind(S1, first);
          yield* reply(request, text("Login timeouts"));
          yield* settle;
          expect(yield* storedTitles(S1)).toStrictEqual([]);
          yield* client(S1, "Why is the pool full?");
          yield* run(S1, ["Too many open connections"]);
          const next = yield* nextRequest(models);
          expect(asked(next)).toContain("Why is the pool full?");
          yield* reply(next, text("Full pool"));
          yield* settle;
          expect((yield* storedTitles(S1)).map(({ data }) => data)).toStrictEqual([
            { title: "Full pool" },
          ]);
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("does not take a reply for the answer to an input it did not see", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [
              {
                kind: "input",
                key: "01KDVDNC000000000000000097",
                data: { from: "pico/jobs", text: "Job 7 is done", notice: true },
              },
            ],
          });
          const notice = yield* lastSeq(S1);
          yield* client(S1, "Why does login time out?");
          yield* run(S1, ["Job 7 finished fine"], "Done", notice);
          yield* settle;
          expect(models.seen).toHaveLength(0);
          yield* run(S1, ["The pool is full"]);
          const sent = asked(yield* nextRequest(models));
          expect(sent).toContain("The pool is full");
          expect(sent).not.toContain("Job 7 finished fine");
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("asks once when a second run ends while the first request is on its way", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      let armed = false;
      const gate = yield* Deferred.make<void>();
      const slow: typeof transcript = {
        ...transcript,
        setup: () =>
          Effect.map(transcript.setup(), (handlers) => ({
            ...handlers,
            read: {
              run: (request, call) =>
                armed && request.where?.field === "kind" && request.where.values.includes("input")
                  ? Effect.suspend(() => {
                      armed = false;
                      return Effect.andThen(Deferred.await(gate), handlers.read.run(request, call));
                    })
                  : handlers.read.run(request, call),
            },
          })),
      };
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* client(S1, "Why does login time out?");
          yield* run(S1, ["The pool is full"]);
          const request = yield* nextRequest(models);
          armed = true;
          yield* run(S1, ["Too many connections"]);
          yield* settle;
          yield* reply(request, text("Login timeouts"));
          yield* settle;
          expect((yield* storedTitles(S1)).length).toBe(1);
          yield* Deferred.succeed(gate, undefined);
          yield* settle;
          expect(models.seen).toHaveLength(1);
        }),
        { transcript: slow },
      );
    }).pipe(Effect.scoped),
  );

  it.effect("stores nothing when a rewind of a later input hides the run that gave the reply", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* client(S1, "Why does login time out?");
          yield* client(S1, "And the retries?");
          const second = yield* lastSeq(S1);
          yield* run(S1, ["The pool is full"]);
          const request = yield* nextRequest(models);
          yield* rewind(S1, second);
          yield* reply(request, text("Login timeouts"));
          yield* settle;
          expect(yield* storedTitles(S1)).toStrictEqual([]);
          yield* run(S1, ["Too many open connections"]);
          const next = yield* nextRequest(models);
          expect(asked(next)).toContain("Too many open connections");
          yield* reply(next, text("Full pool"));
          yield* settle;
          expect((yield* storedTitles(S1)).map(({ data }) => data)).toStrictEqual([
            { title: "Full pool" },
          ]);
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stops the request of a first input a rewind hid when another run ends, so a session has one request",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            const first = yield* lastSeq(S1);
            yield* run(S1, ["The pool is full"]);
            const old = yield* nextRequest(models);
            yield* rewind(S1, first);
            yield* client(S1, "Why is the pool full?");
            yield* run(S1, ["Too many open connections"]);
            const next = yield* nextRequest(models);
            yield* reply(old, text("Stale"));
            yield* settle;
            expect(yield* completionsOf(S1)).toStrictEqual([]);
            yield* reply(next, text("Full pool"));
            yield* settle;
            expect(yield* completionsOf(S1)).toHaveLength(1);
            expect((yield* storedTitles(S1)).map(({ data }) => data)).toStrictEqual([
              { title: "Full pool" },
            ]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stops the request when the session is deleted, without waiting for the model, and stores nothing",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            yield* run(S1, ["The pool is full"]);
            const request = yield* nextRequest(models);
            yield* Actions.call(LoopApi.actions.archive, { session: S1, archived: true });
            expect(yield* Actions.call(LoopApi.actions.delete, { session: S1 })).toStrictEqual({
              _tag: "Deleted",
            });
            expect(models.stopped).toHaveLength(1);
            yield* reply(request, text("Login timeouts"));
            yield* settle;
            expect(yield* completionsOf(S1)).toStrictEqual([]);
            expect(yield* storedTitles(S1)).toStrictEqual([]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("reads the stored title only once it holds the session's request", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      let armed = false;
      const gate = yield* Deferred.make<void>();
      const slow: typeof transcript = {
        ...transcript,
        setup: () =>
          Effect.map(transcript.setup(), (handlers) => ({
            ...handlers,
            read: {
              run: (request, call) =>
                armed && request.where?.field === "kind" && request.where.values.includes("title")
                  ? Effect.tap(handlers.read.run(request, call), () => Deferred.await(gate))
                  : handlers.read.run(request, call),
            },
          })),
      };
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* client(S1, "Why does login time out?");
          yield* run(S1, ["The pool is full"]);
          const request = yield* nextRequest(models);
          armed = true;
          yield* run(S1, ["Too many connections"]);
          yield* settle;
          yield* reply(request, text("Login timeouts"));
          yield* settle;
          armed = false;
          expect((yield* storedTitles(S1)).length).toBe(1);
          yield* Deferred.succeed(gate, undefined);
          yield* settle;
          expect(models.seen).toHaveLength(1);
        }),
        { transcript: slow },
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "asks nothing for the old first input when a try that read it resumes after a rewind and a new input",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const gate = yield* Deferred.make<void>();
        const armed = { on: false };
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            const first = yield* lastSeq(S1);
            armed.on = true;
            yield* run(S1, ["The pool is full"]);
            yield* settle;
            yield* rewind(S1, first);
            yield* client(S1, "Why is the build red?");
            yield* Deferred.succeed(gate, undefined);
            yield* settle;
            expect(models.seen).toHaveLength(0);
            yield* run(S1, ["A test fails"]);
            const request = yield* nextRequest(models);
            expect(asked(request)).toContain("Why is the build red?");
            expect(asked(request)).not.toContain("The pool is full");
          }),
          { transcript: pausing(gate, armed) },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not pair the old first input with the new reply when a try that read it resumes after a rewind, a new input and its reply, whose own request brought no title",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const gate = yield* Deferred.make<void>();
        const armed = { on: false };
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            const first = yield* lastSeq(S1);
            armed.on = true;
            yield* run(S1, ["The pool is full"]);
            yield* settle;
            yield* rewind(S1, first);
            yield* client(S1, "Why is the build red?");
            yield* run(S1, ["A test fails"]);
            const request = yield* nextRequest(models);
            expect(asked(request)).toContain("Why is the build red?");
            yield* reply(request, text(""));
            yield* settle;
            yield* Deferred.succeed(gate, undefined);
            yield* settle;
            expect(models.seen).toHaveLength(1);
            expect(yield* storedTitles(S1)).toStrictEqual([]);
          }),
          { transcript: pausing(gate, armed) },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not let a try that read the old first input stop the request of the newer one",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const gate = yield* Deferred.make<void>();
        const armed = { on: false };
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            const first = yield* lastSeq(S1);
            armed.on = true;
            yield* run(S1, ["The pool is full"]);
            yield* settle;
            yield* rewind(S1, first);
            yield* client(S1, "Why is the build red?");
            yield* run(S1, ["A test fails"]);
            const request = yield* nextRequest(models);
            yield* Deferred.succeed(gate, undefined);
            yield* settle;
            yield* reply(request, text("Red build"));
            yield* settle;
            expect((yield* storedTitles(S1)).map(({ data }) => data)).toStrictEqual([
              { title: "Red build" },
            ]);
            expect(models.seen).toHaveLength(1);
          }),
          { transcript: pausing(gate, armed) },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "replaces the request of an edited first input with the one of the first input that the conversation went back to",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            const first = yield* lastSeq(S1);
            yield* run(S1, ["The pool is full"]);
            yield* reply(yield* nextRequest(models), text(""));
            yield* settle;
            const end = yield* lastSeq(S1);
            yield* rewind(S1, first);
            yield* client(S1, "Why is the build red?");
            yield* run(S1, ["A test fails"]);
            const edited = yield* nextRequest(models);
            yield* rewindAfter(S1, end);
            yield* client(S1, "Thanks");
            yield* run(S1, ["You are welcome"]);
            const back = yield* nextRequest(models);
            expect(asked(back)).toContain("Why does login time out?");
            yield* reply(edited, text("Red build"));
            yield* reply(back, text("Login timeouts"));
            yield* settle;
            expect((yield* storedTitles(S1)).map(({ data }) => data)).toStrictEqual([
              { title: "Login timeouts" },
            ]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("stops the request of a rewound first input when a plugin's input comes first", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* client(S1, "Why does login time out?");
          const first = yield* lastSeq(S1);
          yield* run(S1, ["The pool is full"]);
          const request = yield* nextRequest(models);
          yield* rewind(S1, first);
          yield* client(S1, "Check the build", "acme/opener");
          yield* run(S1, ["A test fails"]);
          yield* settle;
          yield* reply(request, text("Login timeouts"));
          yield* settle;
          expect(yield* completionsOf(S1)).toStrictEqual([]);
          expect(yield* storedTitles(S1)).toStrictEqual([]);
        }),
      );
    }).pipe(Effect.scoped),
  );
});
