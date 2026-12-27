import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { warningsInto } from "@usepico/kernel/testing";
import { LoopApi } from "@usepico/loop/api";
import { fable, nextRequest, reply, text } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { type Seq, TranscriptApi } from "@usepico/transcript/api";
import { remove, subscribed } from "../test/lists.ts";
import {
  asTitles,
  client,
  completionsOf,
  lastSeq,
  made,
  onActionCall,
  run,
  S1,
  S2,
  S3,
  rewind,
  scriptedModels,
  settle,
  storedTitles,
} from "../test/titles.ts";

const asked = (request: { readonly input: { readonly messages: ReadonlyArray<unknown> } }) =>
  JSON.stringify(request.input.messages);

describe("titles written by a model", () => {
  it.effect(
    "asks once for a session a client started, with its first input and the last text of the run that ended, and stores the answer as the title that every list shows",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            const { next } = yield* subscribed;
            yield* client(S1, "Why does login time out?");
            yield* next([{ session: S1, title: "Why does login time out?" }]);
            yield* run(S1, ["Let me check the log", null, "The connection pool is full"]);
            const request = yield* nextRequest(models);
            const sent = asked(request);
            expect(sent).toContain("Why does login time out?");
            expect(sent).toContain("The connection pool is full");
            expect(sent).not.toContain("Let me check the log");
            expect(request.input.model).toStrictEqual(fable);
            expect(request.input.tools).toBeUndefined();
            expect(request.input.system).toHaveLength(1);
            yield* client(S1, "And the retries?");
            yield* run(S1, ["Retries wait one second"]);
            yield* settle;
            expect(models.seen).toHaveLength(1);
            yield* reply(request, text("Login timeouts"));
            yield* next([{ session: S1, title: "Login timeouts" }]);
            const [entry] = yield* storedTitles(S1);
            expect(entry).toMatchObject({ key: "title", data: { title: "Login timeouts" } });
            expect(yield* completionsOf(S1)).toMatchObject([{ purpose: "title", model: fable }]);
            for (let n = 0; n < 5; n += 1) yield* run(S1, [`Answer ${n}`]);
            yield* settle;
            expect(models.seen).toHaveLength(1);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "waits for a run that ended Done and asks with the first input and that run's last text",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            const { next } = yield* subscribed;
            yield* client(S1, "Why does login time out?");
            yield* run(S1, ["Half an answer"], "Interrupted");
            yield* client(S1, "Please go on");
            yield* run(S1, ["Which pool?"], "WaitingForUser");
            yield* settle;
            expect(models.seen).toHaveLength(0);
            yield* client(S1, "The main one");
            yield* run(S1, ["The pool has 5 slots"]);
            const request = yield* nextRequest(models);
            expect(asked(request)).toContain("Why does login time out?");
            expect(asked(request)).toContain("The pool has 5 slots");
            expect(asked(request)).not.toContain("Half an answer");
            expect(asked(request)).not.toContain("Please go on");
            expect(asked(request)).not.toContain("Which pool?");
            yield* reply(request, text("Login timeouts"));
            yield* next([{ session: S1, title: "Login timeouts" }]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the first line, logs one line for each try that fails or gets no title, and asks again after the next run that ends Done",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const warnings: Array<string> = [];
        yield* Effect.provide(
          asTitles(
            models,
            Effect.gen(function* () {
              yield* made(S1);
              const { seen, next } = yield* subscribed;
              yield* client(S1, "Why does login time out?");
              yield* run(S1, ["The pool is full"]);
              const first = yield* nextRequest(models);
              yield* Deferred.fail(first.answer, ActionFailed.failed("no credentials"));
              yield* settle;
              expect(warnings).toHaveLength(1);
              expect(warnings[0]).not.toContain("Why does login time out?");
              yield* run(S1, ["The pool is full again"]);
              yield* reply(yield* nextRequest(models), {
                _tag: "Error",
                model: fable,
                error: { _tag: "Rejected", message: "quota used up" },
              });
              yield* settle;
              expect(warnings).toHaveLength(2);
              expect(warnings[1]).toContain("quota used up");
              yield* run(S1, ["The pool is full once more"]);
              yield* reply(yield* nextRequest(models), text("  \n "));
              yield* settle;
              expect(warnings).toHaveLength(3);
              expect(warnings[2]).toContain("no title");
              yield* run(S1, ["The pool is still full"]);
              yield* reply(yield* nextRequest(models), text("Login timeouts"));
              yield* next([{ session: S1, title: "Login timeouts" }]);
              expect(seen.every((list) => list[0]?.title !== null)).toBe(true);
            }),
          ),
          warningsInto(warnings),
        );
      }).pipe(Effect.scoped),
  );

  describe("which model", () => {
    const small = { provider: "acme", model: "small", effort: "low" };

    it.effect("is the session's own model with its effort when none is set", () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            const own = { ...fable, effort: "high" };
            yield* Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: own });
            yield* client(S1, "Why does login time out?");
            yield* run(S1, ["The pool is full"]);
            expect((yield* nextRequest(models)).input.model).toStrictEqual(own);
          }),
        );
      }).pipe(Effect.scoped),
    );

    it.effect("is the model that the setting names, whatever the session uses", () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            yield* run(S1, ["The pool is full"]);
            expect((yield* nextRequest(models)).input.model).toStrictEqual(small);
          }),
          { settings: { model: small } },
        );
      }).pipe(Effect.scoped),
    );
  });

  describe("which sessions", () => {
    it.effect(
      "leave their first line when a plugin sent the first input, as an automation or a parent session does, and count a notice before the input of a client for none",
      () =>
        Effect.gen(function* () {
          const models = yield* scriptedModels;
          yield* asTitles(
            models,
            Effect.gen(function* () {
              for (const session of [S1, S2, S3]) yield* made(session);
              yield* client(S1, "Every morning", "pico/automation");
              yield* client(S2, "Review the build", "pico/sessions");
              yield* Actions.call(TranscriptApi.actions.write, {
                session: S3,
                entries: [
                  {
                    kind: "input",
                    key: "01KDVDNC000000000000000099",
                    data: { from: "pico/jobs", text: "Job 7 is done", notice: true },
                  },
                ],
              });
              yield* client(S3, "Why does login time out?");
              for (const session of [S1, S2, S3]) yield* run(session, ["Done with it"]);
              const request = yield* nextRequest(models);
              expect(asked(request)).toContain("Why does login time out?");
              expect(asked(request)).not.toContain("Job 7");
              yield* settle;
              expect(models.seen).toHaveLength(1);
            }),
          );
        }).pipe(Effect.scoped),
    );

    it.effect("ask for an input of images only with a note and no image", () =>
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
                  key: "01KDVDNC000000000000000098",
                  data: {
                    from: "pico/server",
                    text: "",
                    images: [
                      { session: S1, hash: "a".repeat(64), mime: "image/png", width: 1, height: 1 },
                    ],
                  },
                },
              ],
            });
            yield* run(S1, ["It is a login form"]);
            const [message] = (yield* nextRequest(models)).input.messages;
            expect(message).toStrictEqual({
              role: "user",
              parts: [
                {
                  type: "text",
                  text: expect.stringContaining("[The message was an image.]"),
                },
              ],
            });
          }),
        );
      }).pipe(Effect.scoped),
    );

    it.effect("count a stored title that cannot be read for none and ask nothing again", () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            const { next } = yield* subscribed;
            yield* client(S1, "Why does login time out?");
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "title", key: "title", data: { name: 1 } }],
            });
            yield* run(S1, ["The pool is full"]);
            yield* settle;
            expect(models.seen).toHaveLength(0);
            yield* next([{ session: S1, title: "Why does login time out?" }]);
          }),
        );
      }).pipe(Effect.scoped),
    );
  });

  describe("while the model answers", () => {
    it.effect("a delete does not wait for it, and its late answer is stored nowhere", () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* made(S2);
            yield* client(S1, "Why does login time out?");
            yield* run(S1, ["The pool is full"]);
            const request = yield* nextRequest(models);
            yield* remove(S1);
            yield* reply(request, text("Login timeouts"));
            yield* settle;
            expect(yield* storedTitles(S1)).toStrictEqual([]);
            expect(yield* storedTitles(S2)).toStrictEqual([]);
          }),
        );
      }).pipe(Effect.scoped),
    );

    it.effect("a session deleted meanwhile ends the try without an entry or a log line", () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const warnings: Array<string> = [];
        yield* Effect.provide(
          asTitles(
            models,
            Effect.gen(function* () {
              yield* made(S1);
              yield* client(S1, "Why does login time out?");
              yield* run(S1, ["The pool is full"]);
              const request = yield* nextRequest(models);
              yield* remove(S1);
              yield* reply(request, text("Login timeouts"));
              yield* settle;
              expect(yield* storedTitles(S1)).toStrictEqual([]);
              expect(warnings).toStrictEqual([]);
            }),
          ),
          warningsInto(warnings),
        );
      }).pipe(Effect.scoped),
    );
  });

  describe("when the transcript cannot be followed", () => {
    it.effect("follows it again a second later, and asks for the runs that end from then on", () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        let broken = true;
        const breaking: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              tail: {
                run: (request, call) =>
                  broken ? Effect.die("the disk is busy") : handlers.tail.run(request, call),
              },
            })),
        };
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* settle;
            yield* TestClock.adjust("1 second");
            broken = false;
            yield* TestClock.adjust("1 second");
            yield* settle;
            yield* client(S1, "Why does login time out?");
            yield* run(S1, ["The pool is full"]);
            expect(asked(yield* nextRequest(models))).toContain("The pool is full");
          }),
          { transcript: breaking },
        );
      }).pipe(Effect.scoped),
    );
  });

  it.effect("leaves the requests of the session's own model as they were", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* client(S1, "Why does login time out?");
          yield* run(S1, ["The pool is full"]);
          const render = Effect.map(
            Actions.call(LoopApi.actions.render, { session: S1 }),
            (all) => {
              if ("_tag" in all) throw new Error("no session");
              const { through: _, ...request } = all;
              return request;
            },
          );
          const before = yield* render;
          const { next } = yield* subscribed;
          yield* reply(yield* nextRequest(models), text("Login timeouts"));
          yield* next([{ session: S1, title: "Login timeouts" }]);
          expect((yield* storedTitles(S1)).length).toBe(1);
          expect(yield* render).toStrictEqual(before);
          expect(before.messages).toHaveLength(2);
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("takes no text from a run that did not end Done, and waits for one that has text", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* client(S1, "Why does login time out?");
          yield* run(S1, ["Half an answer"], "Interrupted");
          yield* run(S1, []);
          yield* run(S1, [null]);
          yield* settle;
          expect(models.seen).toHaveLength(0);
          yield* run(S1, ["The pool is full"]);
          const sent = asked(yield* nextRequest(models));
          expect(sent).toContain("The pool is full");
          expect(sent).not.toContain("Half an answer");
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect("asks for one session while the request of another is still open", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* made(S2);
          yield* client(S1, "Why does login time out?");
          yield* run(S1, ["The pool is full"]);
          yield* nextRequest(models);
          yield* client(S2, "Rename the report");
          yield* run(S2, ["Renamed"]);
          expect(asked(yield* nextRequest(models))).toContain("Rename the report");
        }),
      );
    }).pipe(Effect.scoped),
  );

  describe("when the session changes between the check and the write", () => {
    it.effect("stores the title after another entry came in, which is a conflict", () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        let armed = false;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            yield* run(S1, ["The pool is full"]);
            const request = yield* nextRequest(models);
            armed = true;
            yield* reply(request, text("Login timeouts"));
            yield* settle;
            expect((yield* storedTitles(S1)).map(({ data }) => data)).toStrictEqual([
              { title: "Login timeouts" },
            ]);
          }),
          {
            more: () =>
              onActionCall((value) =>
                armed &&
                value.call.by === "pico/titles" &&
                value.call.action === TranscriptApi.actions.write.name
                  ? Effect.suspend(() => {
                      armed = false;
                      return Effect.as(client(S1, "And the retries?"), value);
                    })
                  : Effect.succeed(value),
              ),
          },
        );
      }).pipe(Effect.scoped),
    );

    it.effect("stores nothing when the first input is rewound just before the write", () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        let armed = false;
        let first: Seq | undefined;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            first = yield* lastSeq(S1);
            yield* run(S1, ["The pool is full"]);
            const request = yield* nextRequest(models);
            armed = true;
            yield* reply(request, text("Login timeouts"));
            yield* settle;
            expect(yield* storedTitles(S1)).toStrictEqual([]);
            // The rewound input is the one the title came from, so the next exchange gets its own.
            yield* client(S1, "Why is the pool full?");
            yield* run(S1, ["Too many open connections"]);
            const next = yield* nextRequest(models);
            expect(asked(next)).toContain("Why is the pool full?");
          }),
          {
            more: () =>
              onActionCall((value) =>
                armed &&
                value.call.by === "pico/titles" &&
                value.call.action === TranscriptApi.actions.write.name
                  ? Effect.suspend(() => {
                      armed = false;
                      return Effect.as(
                        first === undefined ? Effect.void : rewind(S1, first),
                        value,
                      );
                    })
                  : Effect.succeed(value),
              ),
          },
        );
      }).pipe(Effect.scoped),
    );

    it.effect("stores nothing in a session deleted just before the write", () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        let armed = false;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            yield* run(S1, ["The pool is full"]);
            const request = yield* nextRequest(models);
            armed = true;
            yield* reply(request, text("Login timeouts"));
            yield* settle;
            expect(yield* storedTitles(S1)).toStrictEqual([]);
          }),
          {
            more: () =>
              onActionCall((value) =>
                armed &&
                value.call.by === "pico/titles" &&
                value.call.action === TranscriptApi.actions.write.name
                  ? Effect.suspend(() => {
                      armed = false;
                      return Effect.as(
                        Actions.call(TranscriptApi.actions.delete, { session: S1 }),
                        value,
                      );
                    })
                  : Effect.succeed(value),
              ),
          },
        );
      }).pipe(Effect.scoped),
    );
  });
});
