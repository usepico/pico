import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { Hooks } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { Actions } from "@usepico/kernel-api";
import { nextRequest, reply, text } from "@usepico/models/testing";
import { kept, remove, S1, tempDir, withReplies, write } from "../test/html.ts";

describe("a session deleted while its reply is being finished", () => {
  it.effect("leaves no copy behind, though the copy was made before the delete", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* write(`${dir}/tides.html`, "<h1>Harbor tides</h1>");
      const waiting = yield* Deferred.make<void>();
      let copied: ReadonlyArray<string> = [];
      yield* withReplies(
        dir,
        (models) =>
          Effect.gen(function* () {
            yield* Actions.call(LoopApi.actions.send, {
              session: S1,
              id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
              text: "show me",
            });
            yield* reply(yield* nextRequest(models), text("![](tides.html)"));
            yield* Deferred.await(waiting);
            copied = yield* kept(dir);
            yield* remove(S1);
          }),
        {
          handlers: Hooks.on(
            LoopApi.hooks.reply,
            (value) =>
              Effect.andThen(
                Deferred.succeed(waiting, undefined),
                Effect.never.pipe(Effect.as(value)),
              ),
            { stage: "filter" },
          ),
        },
      );
      expect(copied).not.toStrictEqual([]);
      expect(yield* kept(dir)).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
