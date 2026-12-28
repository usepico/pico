import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  asUi,
  create,
  jobsOf,
  R1,
  R2,
  scriptedModels,
  sendDirectly,
  spawnDirectly,
  tempDir,
} from "../test/sessions.ts";

describe("pico/sessions/send", () => {
  it.effect(
    "answers NotYourChild, with data and no text, for a session that is not a child, one that is a child of another session, and an id that is no ULID, and starts no job",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            yield* create(R2, dir);
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die(spawned._tag);
            return {
              child: spawned.session,
              notChild: yield* sendDirectly({ child: R2, prompt: "hi", session: R1 }),
              notUlid: yield* sendDirectly({ child: "child-1", prompt: "hi", session: R1 }),
              notParent: yield* sendDirectly({ child: spawned.session, prompt: "hi", session: R2 }),
              jobs: (yield* jobsOf(R1)).jobs,
            };
          }),
        );
        expect(seen.notChild).toStrictEqual({ _tag: "NotYourChild", child: R2 });
        expect(seen.notUlid).toStrictEqual({ _tag: "NotYourChild", child: "child-1" });
        expect(seen.notParent).toStrictEqual({ _tag: "NotYourChild", child: seen.child });
        expect(seen.jobs).toHaveLength(1);
      }).pipe(Effect.scoped),
  );
});
