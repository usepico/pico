import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { SessionsApi } from "@usepico/sessions/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  found,
  callVia,
  create,
  jobsOf,
  R1,
  R2,
  scriptedModels,
  spawnVia,
  started,
  tempDir,
} from "../test/sessions.ts";

const worker = { profiles: { worker: { deny: ["pico/sessions/*"] } } };

describe("the answers of session_spawn and session_send the model can act on", () => {
  it.effect(
    "are CwdNotFound for a relative, missing or file cwd, ProfileNotFound with the known profiles, and NotYourChild for a session the caller did not start, and none starts a session or a job",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            yield* create(R2, dir);
            const spawn = (input: Record<string, string>) =>
              Effect.map(
                callVia(models, R1, "session_spawn", { prompt: "Say ok", ...input }),
                ({ result }) => result,
              );
            return {
              relative: yield* spawn({ cwd: "plugins" }),
              missing: yield* spawn({ cwd: `${dir}/missing` }),
              file: yield* spawn({ cwd: `${dir}/sessions/sessions.db` }),
              profile: yield* spawn({ cwd: dir, profile: "nope" }),
              notChild: (yield* callVia(models, R1, "session_send", { child: R2, prompt: "hi" }))
                .result,
              notUlid: (yield* callVia(models, R1, "session_send", {
                child: "child-1",
                prompt: "hi",
              })).result,
              notParent: yield* Effect.gen(function* () {
                const { child } = yield* spawnVia(models, R1, { prompt: "Say ok", cwd: dir });
                if (child === undefined) return yield* Effect.die("no child");
                return yield* found(SessionsApi.actions.send, { child, prompt: "hi", session: R2 });
              }),
              sessions: yield* Actions.call(TranscriptApi.actions.list, {}),
              jobs: (yield* jobsOf(R1)).jobs,
            };
          }),
          { profiles: worker },
        );
        const cwdNotFound = (cwd: string) => ({
          failed: false,
          text: `${cwd} is not an absolute path to a directory that exists. Pass your own working directory, or make the directory first.`,
          output: { _tag: "CwdNotFound", cwd },
        });
        expect(seen.relative).toMatchObject(cwdNotFound("plugins"));
        expect(seen.missing).toMatchObject(cwdNotFound(`${dir}/missing`));
        expect(seen.file).toMatchObject(cwdNotFound(`${dir}/sessions/sessions.db`));
        expect(seen.profile).toMatchObject({
          failed: false,
          text: "No profile is named nope. Known profiles: worker.",
          output: { _tag: "ProfileNotFound", profile: "nope", known: ["worker"] },
        });
        expect(seen.notChild).toMatchObject({
          failed: false,
          text: `You cannot send to session ${R2}: you did not start it, or it was deleted. Send only to the sessions session_spawn started for you that were not deleted.`,
          output: { _tag: "NotYourChild", child: R2 },
        });
        expect(seen.notUlid).toMatchObject({
          failed: false,
          text: "You cannot send to session child-1: you did not start it, or it was deleted. Send only to the sessions session_spawn started for you that were not deleted.",
          output: { _tag: "NotYourChild", child: "child-1" },
        });
        expect(seen.notParent).toMatchObject({ _tag: "NotYourChild" });
        expect(seen.sessions).toHaveLength(3);
        expect(seen.jobs).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is ProfilesOff for a profile while pico/profiles is off, and a spawn without one works",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const off = yield* callVia(models, R1, "session_spawn", {
              prompt: "Say ok",
              cwd: dir,
              profile: "x",
            });
            const sessions = (yield* Actions.call(TranscriptApi.actions.list, {})).length;
            const plain = yield* spawnVia(models, R1, { prompt: "Say ok", cwd: dir });
            return { off: off.result, sessions, plain: plain.result };
          }),
        );
        expect(seen.off).toMatchObject({
          failed: false,
          text: "pico/profiles is off, so no profile can limit the child's tools and x was not given to it. Spawn without profile, or tell the user.",
          output: { _tag: "ProfilesOff" },
        });
        expect(seen.sessions).toBe(1);
        expect(seen.plain).toMatchObject({ output: { _tag: "Spawned" } });
      }).pipe(Effect.scoped),
  );
});
