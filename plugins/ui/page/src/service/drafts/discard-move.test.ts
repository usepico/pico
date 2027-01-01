import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { WorkspaceId } from "@usepico/workspaces/api";
import { allOf, deviceFile, openDrafts, png, reload, s1, s2 } from "../../../test/drafts.ts";

const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");

describe("a draft discarded while its move is being written", () => {
  for (const ending of ["the move ended", "a reload"] as const)
    it.effect(`stays away after ${ending}`, () =>
      Effect.gen(function* () {
        const file = yield* deviceFile;
        const window = yield* openDrafts(file);
        const { drafts } = window;
        yield* drafts.attach(s1, [png("a.png", "a")]);
        yield* drafts.begin(s1, workspace);
        yield* window.written;
        const busy = yield* Deferred.make<void>();
        yield* window.sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* Effect.yieldNow;
        const moving = yield* Effect.forkChild(drafts.move(s1, s2));
        yield* window.stored;
        expect(yield* drafts.discard(s1)).toBe(true);
        if (ending === "the move ended") {
          yield* Deferred.succeed(busy, undefined);
          yield* Fiber.join(moving);
          expect(yield* allOf(window)).toStrictEqual([]);
          yield* window.written;
          yield* window.close;
        } else yield* reload(window, file);
        expect(yield* allOf(yield* openDrafts(file))).toStrictEqual([]);
      }).pipe(Effect.scoped),
    );

  it.effect("is not moved once it was discarded", () =>
    Effect.gen(function* () {
      const { drafts } = yield* openDrafts(yield* deviceFile);
      yield* drafts.begin(s1, workspace);
      yield* drafts.update(s1, (draft) => ({ ...draft, text: "typed" }));
      expect(yield* drafts.discard(s1)).toBe(true);
      expect(yield* drafts.move(s1, s2)).toBe(s1);
      yield* drafts.restore(s1);
      expect(yield* drafts.of(s1)).toMatchObject({ session: s1, text: "typed" });
    }).pipe(Effect.scoped),
  );
});
