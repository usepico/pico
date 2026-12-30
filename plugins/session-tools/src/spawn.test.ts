import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import * as Stream from "effect/Stream";
import type { Profile } from "@usepico/profiles/api";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { SessionsApi } from "@usepico/sessions/api";
import { TitlesApi } from "@usepico/titles/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  callVia,
  nope,
  opus,
  R1,
  scriptedModels,
  type ScriptedModels,
  sonnet,
  spawnVia,
  started,
  tempDir,
  untilSleeping,
} from "../test/session-tools.ts";

const worker: ReadonlyArray<Profile> = [
  { name: "restricted", allow: ["pico/session-tools/spawn"] },
  { name: "jobless", off: [JobsApi.name] },
];

const titleOf = (session: string) =>
  Actions.subscribe(TitlesApi.actions.list, {}).pipe(
    Effect.flatMap((lists) =>
      Stream.runHead(
        Stream.filter(lists, (list) =>
          list.some((row) => row.session === session && row.title !== null),
        ),
      ),
    ),
    Effect.map((head) =>
      head._tag === "Some" ? head.value.find((row) => row.session === session)?.title : undefined,
    ),
    Effect.scoped,
  );

const nothingMade = (dir: string) =>
  Effect.gen(function* () {
    const children = yield* Actions.subscribe(SessionsApi.actions.children, {});
    return {
      sessions: (yield* Actions.call(TranscriptApi.actions.list, {})).map(({ id }) => id),
      children: yield* Stream.runHead(children),
      jobs: (yield* Actions.call(JobsApi.actions.list, { session: R1 })).jobs,
      dir,
    };
  }).pipe(Effect.scoped);

describe("session_spawn", () => {
  it.effect(
    "starts a child with the model's title, trimmed with its line breaks as spaces, and sends no request to write a title",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const first = yield* spawnVia(models, R1, {
              prompt: "Find it",
              cwd: dir,
              title: "Find the login timeout",
            });
            const second = yield* spawnVia(models, R1, {
              prompt: "Find it",
              cwd: dir,
              title: " a\nb ",
            });
            if (first.child === undefined || second.child === undefined)
              return yield* Effect.die("no child");
            return {
              first,
              second,
              firstTitle: yield* titleOf(first.child),
              secondTitle: yield* titleOf(second.child),
              jobTitles: (yield* Actions.call(JobsApi.actions.list, { session: R1 })).jobs.map(
                ({ title }) => title,
              ),
              childRequest: (yield* models.next(first.child)).input,
            };
          }),
        );
        const { child } = seen.first;
        expect(seen.first.result).toMatchObject({
          failed: false,
          text: `Started session ${child}. Its report arrives as a notice when it finishes.`,
          action: "pico/session-tools/spawn",
          output: { _tag: "Spawned", session: child },
        });
        expect(seen.firstTitle).toBe("Find the login timeout");
        expect(seen.secondTitle).toBe("a b");
        expect(seen.jobTitles.toSorted()).toStrictEqual(["Find the login timeout", "a b"]);
        expect(seen.childRequest.messages).toStrictEqual([
          {
            role: "user",
            parts: [{ type: "text", text: "[from pico/sessions]\nFind it" }],
          },
        ]);
        expect(
          models.seen.filter(({ system }) =>
            (system ?? []).some((part) => part.includes("write the title")),
          ),
        ).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts a child whose title is blank, which is named by the first line of its prompt",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const spawned = yield* spawnVia(models, R1, {
              prompt: "Find the slow query\nit is in the report page",
              cwd: dir,
              title: "  ",
            });
            return {
              spawned,
              jobTitles: (yield* Actions.call(JobsApi.actions.list, { session: R1 })).jobs.map(
                ({ title }) => title,
              ),
            };
          }),
        );
        expect(seen.spawned.result).toMatchObject({ failed: false, output: { _tag: "Spawned" } });
        expect(seen.jobTitles).toStrictEqual(["Find the slow query"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the child the model the model asked for, and the parent's when it asked for none",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const own = yield* spawnVia(models, R1, { prompt: "x", cwd: dir, title: "Own" });
            const asked = yield* spawnVia(models, R1, {
              prompt: "x",
              cwd: dir,
              title: "Asked",
              model: sonnet,
            });
            if (own.child === undefined || asked.child === undefined)
              return yield* Effect.die("no child");
            return {
              own: (yield* models.next(own.child)).input.model,
              asked: (yield* models.next(asked.child)).input.model,
            };
          }),
        );
        expect(seen).toStrictEqual({ own: opus, asked: sonnet });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is refused with the message of the model check for a model pico does not have, and nothing is created",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const { result } = yield* callVia(models, R1, "session_spawn", {
              prompt: "x",
              cwd: dir,
              title: "x",
              model: nope,
            });
            return { result, made: yield* nothingMade(dir) };
          }),
        );
        expect(seen.result).toMatchObject({
          failed: true,
          text: expect.stringContaining("anthropic has no model claude-nope"),
        });
        expect(seen.made.sessions).toStrictEqual([R1]);
        expect(seen.made.jobs).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is refused for an unknown profile with the known names, a missing directory and a profile while pico/profiles is off, with the text the model reads, and nothing is created",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const call = (models: ScriptedModels, input: Record<string, string>) =>
          Effect.map(
            callVia(models, R1, "session_spawn", { prompt: "x", title: "x", ...input }),
            ({ result }) => result,
          );
        const known = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            return {
              profile: yield* call(models, { cwd: dir, profile: "nope" }),
              relative: yield* call(models, { cwd: "plugins" }),
              missing: yield* call(models, { cwd: `${dir}/missing` }),
              made: yield* nothingMade(dir),
            };
          }),
          { profiles: worker },
        );
        expect(known.profile).toMatchObject({
          failed: false,
          text: "No profile is named nope. Known profiles: jobless, restricted.",
          output: { _tag: "ProfileNotFound", profile: "nope", known: ["jobless", "restricted"] },
        });
        expect(known.relative).toMatchObject({
          failed: false,
          text: "plugins is not an absolute path to a directory that exists. Pass your own working directory, or make the directory first.",
          output: { _tag: "CwdNotFound", cwd: "plugins" },
        });
        expect(known.missing).toMatchObject({ output: { _tag: "CwdNotFound" } });
        expect(known.made.sessions).toStrictEqual([R1]);
        expect(known.made.children).toMatchObject({ value: [] });
        expect(known.made.jobs).toStrictEqual([]);
        const offModels = yield* scriptedModels;
        const off = yield* asUi(
          yield* tempDir,
          offModels,
          Effect.gen(function* () {
            yield* started(R1, dir);
            return {
              off: yield* call(offModels, { cwd: dir, profile: "x" }),
              made: yield* nothingMade(dir),
            };
          }),
        );
        expect(off.off).toMatchObject({
          failed: false,
          text: "pico/profiles is off, so no profile can limit the child's tools and x was not given to it. Spawn without profile, or tell the user.",
          output: { _tag: "ProfilesOff" },
        });
        expect(off.made.sessions).toStrictEqual([R1]);
        expect(off.made.jobs).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "waits for a handler of pico/sessions' spawned hook that takes 8 seconds, and answers started",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const slow = Plugin.define(Plugin.api("acme/slow", {}), {
          setup: () =>
            Hooks.on(
              SessionsApi.hooks.spawned,
              (value) => Effect.as(Effect.sleep("8 seconds"), value),
              {
                stage: "extend",
              },
            ),
        });
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const call = yield* Effect.forkChild(
              callVia(models, R1, "session_spawn", { prompt: "x", cwd: dir, title: "Slow" }),
            );
            yield* untilSleeping(8000);
            yield* TestClock.adjust("8 seconds");
            return (yield* Fiber.join(call)).result;
          }),
          { more: [slow] },
        );
        expect(seen).toMatchObject({ failed: false, output: { _tag: "Spawned" } });
      }).pipe(Effect.scoped),
  );
});
