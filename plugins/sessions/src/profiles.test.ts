import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ProfilesApi } from "@usepico/profiles/api";
import {
  answer,
  asUi,
  found,
  R1,
  R2,
  scriptedModels,
  spawnDirectly,
  spawnVia,
  started,
  tempDir,
  text,
  toolNames,
} from "../test/sessions.ts";

const worker = { profiles: { worker: { deny: ["pico/sessions/*"] } } };

const sessionTools = ["session_spawn", "session_send"];

describe("the profile of a child session", () => {
  it.effect(
    "is the one spawn names, else the parent's, else none, and the child's model sees only the tools it allows",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const named = yield* spawnVia(models, R1, {
              prompt: "Say ok",
              cwd: dir,
              profile: "worker",
            });
            const plain = yield* spawnVia(models, R1, { prompt: "Say ok", cwd: dir });
            yield* answer(models, R1, text("等着"));
            if (named.child === undefined || plain.child === undefined)
              return yield* Effect.die("no child");
            yield* found(ProfilesApi.actions.assign, { session: R2, profile: "worker" });
            yield* started(R2, dir);
            const inherited = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R2 });
            if (inherited._tag !== "Spawned") return yield* Effect.die(inherited._tag);
            const of = (session: typeof R1) => found(ProfilesApi.actions.of, { session });
            return {
              parentTools: toolNames(named.request),
              namedTools: toolNames(yield* models.next(named.child)),
              plainTools: toolNames(yield* models.next(plain.child)),
              inheritedTools: toolNames(yield* models.next(inherited.session)),
              profiles: {
                named: yield* of(named.child),
                plain: yield* of(plain.child),
                inherited: yield* of(inherited.session),
              },
            };
          }),
          { profiles: worker },
        );
        expect(seen.parentTools).toEqual(expect.arrayContaining(sessionTools));
        expect(seen.plainTools).toEqual(expect.arrayContaining(sessionTools));
        for (const tools of [seen.namedTools, seen.inheritedTools]) {
          expect(tools).toEqual(expect.arrayContaining(["jobs", "wait", "cancel"]));
          expect(tools).not.toEqual(expect.arrayContaining(["session_spawn"]));
          expect(tools).not.toEqual(expect.arrayContaining(["session_send"]));
        }
        expect(seen.profiles).toStrictEqual({ named: "worker", plain: null, inherited: "worker" });
      }).pipe(Effect.scoped),
  );
});
