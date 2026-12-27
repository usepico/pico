import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import type { SessionId } from "@usepico/transcript/api";
import {
  archive,
  asUi,
  create,
  R1,
  R2,
  scriptedModels,
  spawnDirectly,
  tempDir,
} from "../test/sessions.ts";

const parentOf = (session: SessionId) => Actions.call(SessionsApi.actions.parent, { session });

describe("parent", () => {
  it.effect(
    "answers the session that spawned a child, and null for a session that spawned nothing, for the parent itself, for a session that does not exist and for a child once it is deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* create(R1, dir);
            const spawned = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            if (spawned._tag !== "Spawned") return yield* Effect.die("no child");
            const child = spawned.session;
            const before = yield* parentOf(child);
            const root = yield* parentOf(R1);
            const missing = yield* parentOf(R2);
            yield* archive(child);
            yield* Actions.call(LoopApi.actions.delete, { session: child });
            return { before, root, missing, after: yield* parentOf(child) };
          }),
        );
        expect(seen).toStrictEqual({ before: R1, root: null, missing: null, after: null });
      }).pipe(Effect.scoped),
  );
});
