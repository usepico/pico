import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { InputId } from "@usepico/loop/api";
import { Actions, Hooks } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { nextRequest, reply, text } from "@usepico/models/testing";
import { holdingLookup, kept, remove, S1, tempDir, withReplies, write } from "../test/html.ts";

describe("a page for a session that is gone", () => {
  it.effect(
    "is not copied by a reply whose session lookup was answered before the delete finished, and no folder is left",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* write(`${dir}/tides.html`, "<h1>Harbor tides</h1>");
        const reached = yield* Deferred.make<void>();
        const release = yield* Deferred.make<void>();
        const holding = holdingLookup(reached, release);
        const handled = yield* Deferred.make<void>();
        yield* withReplies(
          dir,
          (models) =>
            Effect.gen(function* () {
              yield* Actions.call(LoopApi.actions.send, {
                session: S1,
                id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
                text: "show me",
              });
              const request = yield* nextRequest(models);
              yield* holding.arm;
              yield* reply(request, text("![](tides.html)"));
              yield* Deferred.await(reached);
              const deleting = yield* Effect.forkChild(remove(S1));
              yield* Deferred.await(handled);
              yield* Deferred.succeed(release, undefined);
              yield* Fiber.join(deleting);
            }),
          {
            transcripts: holding.transcript,
            handlers: Hooks.on(
              LoopApi.hooks.deleted,
              (deleted) => Effect.as(Deferred.succeed(handled, undefined), deleted),
              { stage: "filter" },
            ),
          },
        );
        expect(yield* kept(dir)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});
