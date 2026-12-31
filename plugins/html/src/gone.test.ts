import { describe, expect, it } from "@effect/vitest";
import { existsSync } from "node:fs";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { Actions } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { nextRequest, reply, text } from "@usepico/models/testing";
import { kept, makeFolder, remove, S1, sha256, tempDir, withReplies, write } from "../test/html.ts";

const content = "<h1>Harbor tides</h1>";

describe("a session deleted while a page of its reply is being stored", () => {
  it.live("is deleted once the copy is complete, and leaves no copy behind", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* write(`${dir}/tides.html`, content);
      // A named pipe in place of the temporary file holds the store at its open until a reader comes.
      const folder = `${dir}/html/${S1}`;
      yield* makeFolder(folder);
      const partial = `${folder}/${sha256(content)}.partial`;
      Bun.spawnSync(["mkfifo", partial]);
      const seen = yield* withReplies(dir, (models) =>
        Effect.gen(function* () {
          yield* Actions.call(LoopApi.actions.send, {
            session: S1,
            id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK"),
            text: "show me",
          });
          yield* reply(yield* nextRequest(models), text("![](tides.html)"));
          while (!existsSync(`${folder}/${sha256(content)}`)) yield* Effect.sleep("20 millis");
          const deleting = yield* Effect.forkScoped(remove(S1));
          yield* Effect.sleep("500 millis");
          const heldWhile = deleting.pollUnsafe() === undefined;
          yield* Effect.promise(() => Bun.spawn(["cat", partial], { stdout: "ignore" }).exited);
          yield* Fiber.join(deleting);
          return { heldWhile, left: yield* kept(dir) };
        }),
      );
      expect(seen).toStrictEqual({ heldWhile: true, left: [] });
    }).pipe(Effect.scoped),
  );
});
