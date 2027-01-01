import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { nextRequest, reply, text } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { type TranscriptApi } from "@usepico/transcript/api";
import {
  asTitles,
  client,
  lastSeq,
  made,
  rewind,
  run,
  S1,
  scriptedModels,
  settle,
  storedTitles,
} from "../test/titles.ts";
import { titleKind } from "./entry.ts";

// Holds reads of S1 that a try of pico/titles makes, each spec once and in order: the first read that
// matches waits for its gate before it runs, or after it, when `after` is set.
interface Hold {
  readonly match: (request: typeof TranscriptApi.actions.read.input.Type) => boolean;
  readonly gate: Deferred.Deferred<void>;
  readonly after?: true;
}

const holding = (holds: Array<Hold>): typeof transcript => ({
  ...transcript,
  setup: () =>
    Effect.map(transcript.setup(), (handlers) => ({
      ...handlers,
      read: {
        run: (request, call) =>
          Effect.suspend(() => {
            const index = holds.findIndex(({ match }) => match(request));
            const hold = holds[index];
            if (hold === undefined) return handlers.read.run(request, call);
            holds.splice(index, 1);
            return hold.after === true
              ? Effect.tap(handlers.read.run(request, call), () => Deferred.await(hold.gate))
              : Effect.andThen(Deferred.await(hold.gate), handlers.read.run(request, call));
          }),
      },
    })),
});

const readsKind = (kind: string) => (request: typeof TranscriptApi.actions.read.input.Type) =>
  request.where?.field === "kind" && request.where.values.includes(kind);

const startsATry = (request: typeof TranscriptApi.actions.read.input.Type) =>
  readsKind("rewind")(request) || (request.order === "desc" && request.where === undefined);

const asked = (request: { readonly input: { readonly messages: ReadonlyArray<unknown> } }) =>
  JSON.stringify(request.input.messages);

describe("which try of pico/titles holds the request of a session", () => {
  it.effect(
    "keeps the request of the try that saw the newer rewind when a try that read the old first input resumes with the same newest entry",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        const [start, stale, rewound, open] = yield* Effect.all([
          Deferred.make<void>(),
          Deferred.make<void>(),
          Deferred.make<void>(),
          Deferred.make<void>(),
        ]);
        const holds: Array<Hold> = [];
        yield* asTitles(
          models,
          Effect.gen(function* () {
            yield* made(S1);
            yield* client(S1, "Why does login time out?");
            const first = yield* lastSeq(S1);
            holds.push(
              { match: startsATry, gate: start },
              { match: readsKind("input"), gate: stale, after: true },
              { match: readsKind("rewind"), gate: rewound },
              { match: readsKind(titleKind), gate: open },
            );
            yield* run(S1, ["The pool is full"]);
            yield* run(S1, ["The pool is full"]);
            yield* settle;
            yield* Deferred.succeed(start, undefined);
            yield* settle;
            yield* rewind(S1, first);
            yield* client(S1, "Why is the build red?");
            yield* Deferred.succeed(rewound, undefined);
            yield* settle;
            yield* run(S1, ["A test fails"]);
            yield* settle;
            yield* Deferred.succeed(stale, undefined);
            yield* Deferred.succeed(open, undefined);
            const request = yield* nextRequest(models);
            expect(asked(request)).toContain("Why is the build red?");
            yield* reply(request, text("Red build"));
            yield* settle;
            expect((yield* storedTitles(S1)).map(({ data }) => data)).toStrictEqual([
              { title: "Red build" },
            ]);
          }),
          { transcript: holding(holds) },
        );
      }).pipe(Effect.scoped),
  );
});
