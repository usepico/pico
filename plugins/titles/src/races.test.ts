import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import { transcript } from "@usepico/transcript";
import { reply, text } from "@usepico/models/testing";
import {
  asTitles,
  client,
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

const asked = (request: { readonly input: { readonly messages: ReadonlyArray<unknown> } }) =>
  JSON.stringify(request.input.messages);

const answerAll = (
  models: Effect.Success<typeof scriptedModels>,
  order: "oldest first" | "newest first",
) =>
  Effect.gen(function* () {
    yield* settle;
    const held = Array.from(yield* Queue.takeAll(models.requests));
    for (const request of order === "oldest first" ? held : held.toReversed()) {
      yield* reply(request, text(asked(request).includes("Question A2") ? "Title A2" : "Title A"));
    }
    yield* settle;
  });

const titles = () => Effect.map(storedTitles(S1), (entries) => entries.map(({ data }) => data));

describe("the title of a session whose first message was edited and brought back", () => {
  for (const order of ["oldest first", "newest first"] as const) {
    it.effect(
      `stores one title from the first message on the conversation after A, A2, A, answered ${order}`,
      () =>
        Effect.gen(function* () {
          const models = yield* scriptedModels;
          yield* asTitles(
            models,
            Effect.gen(function* () {
              yield* made(S1);
              yield* client(S1, "Question A");
              const first = yield* lastSeq(S1);
              yield* run(S1, ["Answer A"]);
              const end = yield* lastSeq(S1);
              yield* settle;
              yield* rewind(S1, first);
              yield* client(S1, "Question A2");
              yield* run(S1, ["Answer A2"]);
              yield* settle;
              yield* rewindAfter(S1, end);
              yield* run(S1, ["Answer A again"]);
              yield* answerAll(models, order);
              expect(yield* titles()).toStrictEqual([{ title: "Title A" }]);
            }),
          );
        }).pipe(Effect.scoped),
    );

    it.effect(`stores one title from the edited first message after A, A2, answered ${order}`, () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Question A");
            const first = yield* lastSeq(S1);
            yield* run(S1, ["Answer A"]);
            yield* settle;
            yield* rewind(S1, first);
            yield* client(S1, "Question A2");
            yield* run(S1, ["Answer A2"]);
            yield* answerAll(models, order);
            expect(yield* titles()).toStrictEqual([{ title: "Title A2" }]);
          }),
        );
      }).pipe(Effect.scoped),
    );

    it.effect(
      `stores one title when the reply the open request titles came from a run that an edit took back, answered ${order}`,
      () =>
        Effect.gen(function* () {
          const models = yield* scriptedModels;
          yield* asTitles(
            models,
            Effect.gen(function* () {
              yield* made(S1);
              yield* client(S1, "Question A");
              yield* client(S1, "Question B");
              const second = yield* lastSeq(S1);
              yield* run(S1, ["Answer to both"]);
              yield* settle;
              yield* rewind(S1, second);
              yield* client(S1, "Question B2");
              yield* run(S1, ["Answer B2"]);
              yield* answerAll(models, order);
              expect(yield* titles()).toStrictEqual([{ title: "Title A" }]);
            }),
          );
        }).pipe(Effect.scoped),
    );
  }
});

describe("the title of a session when a try of pico/titles waits while the first message is edited and brought back", () => {
  it.effect("stores the title of the first message that is on the conversation", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      const gate = yield* Deferred.make<void>();
      const armed = { on: false };
      const slow: typeof transcript = {
        ...transcript,
        setup: () =>
          Effect.map(transcript.setup(), (handlers) => ({
            ...handlers,
            read: {
              run: (request, call) =>
                armed.on &&
                request.where?.field === "kind" &&
                request.where.values.includes("input")
                  ? Effect.suspend(() => {
                      armed.on = false;
                      return Effect.tap(handlers.read.run(request, call), () =>
                        Deferred.await(gate),
                      );
                    })
                  : handlers.read.run(request, call),
            },
          })),
      };
      yield* asTitles(
        models,
        Effect.gen(function* () {
          yield* made(S1);
          yield* client(S1, "Question A");
          const first = yield* lastSeq(S1);
          yield* run(S1, ["Answer A"]);
          const end = yield* lastSeq(S1);
          yield* settle;
          yield* rewind(S1, first);
          yield* client(S1, "Question A2");
          armed.on = true;
          yield* run(S1, ["Answer A2"]);
          yield* settle;
          yield* rewindAfter(S1, end);
          yield* run(S1, ["Answer A again"]);
          yield* settle;
          yield* Deferred.succeed(gate, undefined);
          yield* answerAll(models, "oldest first");
          expect(yield* titles()).toStrictEqual([{ title: "Title A" }]);
        }),
        { transcript: slow },
      );
    }).pipe(Effect.scoped),
  );
});
