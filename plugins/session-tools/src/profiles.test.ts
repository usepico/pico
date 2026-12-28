import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { JobsApi } from "@usepico/jobs/api";
import type { Profile } from "@usepico/profiles/api";
import { Actions } from "@usepico/kernel-api";
import { ProfilesApi } from "@usepico/profiles/api";
import { SessionsApi } from "@usepico/sessions/api";
import {
  answer,
  asUi,
  create,
  R1,
  scriptedModels,
  spawnVia,
  started,
  tempDir,
  text,
  toolNames,
} from "../test/session-tools.ts";
import { SessionId } from "@usepico/transcript/api";

const R2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");

const profiles: ReadonlyArray<Profile> = [
  { name: "restricted", allow: ["pico/session-tools/spawn"] },
  { name: "jobless", off: [JobsApi.name] },
];

const of = (session: SessionId) => Actions.call(ProfilesApi.actions.of, { session });

describe("the profile of a child started with session_spawn", () => {
  it.effect(
    "is the one the call names, else the parent's, else none, and the child's model sees only the tools the profile allows",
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
              prompt: "x",
              cwd: dir,
              title: "Named",
              profile: "restricted",
            });
            const plain = yield* spawnVia(models, R1, { prompt: "x", cwd: dir, title: "Plain" });
            yield* answer(models, R1, text("等着"));
            if (named.child === undefined || plain.child === undefined)
              return yield* Effect.die("no child");
            yield* Actions.call(ProfilesApi.actions.assign, { session: R2, profile: "restricted" });
            yield* create(R2, dir);
            const inherited = yield* Actions.call(SessionsApi.actions.spawn, {
              prompt: "x",
              cwd: dir,
              session: R2,
            });
            if (inherited._tag !== "Spawned") return yield* Effect.die(inherited._tag);
            return {
              parentTools: toolNames(named.request),
              named: toolNames(yield* models.next(named.child)),
              plain: toolNames(yield* models.next(plain.child)),
              inherited: toolNames(yield* models.next(inherited.session)),
              profiles: {
                named: yield* of(named.child),
                plain: yield* of(plain.child),
                inherited: yield* of(inherited.session),
              },
            };
          }),
          { profiles },
        );
        expect(seen.parentTools.toSorted()).toStrictEqual(
          ["cancel", "jobs", "session_send", "session_spawn", "wait"].toSorted(),
        );
        expect(seen.plain.toSorted()).toStrictEqual(seen.parentTools.toSorted());
        expect(seen.named).toStrictEqual(["session_spawn"]);
        expect(seen.inherited).toStrictEqual(["session_spawn"]);
        expect(seen.profiles).toStrictEqual({
          named: "restricted",
          plain: null,
          inherited: "restricted",
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns the plugins off in the profile off for a child that gets it from its parent",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* Actions.call(ProfilesApi.actions.assign, { session: R1, profile: "jobless" });
            yield* started(R1, dir);
            const { request, child } = yield* spawnVia(models, R1, {
              prompt: "x",
              cwd: dir,
              title: "Jobless",
            });
            if (child === undefined) return yield* Effect.die("no child");
            return { parent: toolNames(request), child: toolNames(yield* models.next(child)) };
          }),
          { profiles },
        );
        expect(seen.parent.toSorted()).toStrictEqual(["session_send", "session_spawn"]);
        expect(seen.child.toSorted()).toStrictEqual(["session_send", "session_spawn"]);
      }).pipe(Effect.scoped),
  );

  it.effect("never gets a tool the parent's profile denies, whichever profile the call names", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* Actions.call(ProfilesApi.actions.assign, { session: R1, profile: "restricted" });
          yield* started(R1, dir);
          const { child } = yield* spawnVia(models, R1, {
            prompt: "x",
            cwd: dir,
            title: "Looser",
            profile: "jobless",
          });
          if (child === undefined) return yield* Effect.die("no child");
          return { tools: toolNames(yield* models.next(child)), profile: yield* of(child) };
        }),
        { profiles },
      );
      expect(seen).toStrictEqual({ tools: ["session_spawn"], profile: "jobless" });
    }).pipe(Effect.scoped),
  );
});
