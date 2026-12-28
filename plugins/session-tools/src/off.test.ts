import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { sessionTools } from "@usepico/session-tools";
import { SessionsApi } from "@usepico/sessions/api";
import { JobsApi } from "@usepico/jobs/api";
import { TranscriptApi } from "@usepico/transcript/api";
import {
  answer,
  asUi,
  R1,
  readAll,
  runEnds,
  scriptedModels,
  spawnVia,
  started,
  tempDir,
  text,
  toolNames,
  until,
} from "../test/session-tools.ts";

describe("pico/session-tools requires", () => {
  it("only pico/sessions and pico/tools", () => {
    expect(sessionTools.requires.map(({ name }) => name).toSorted()).toStrictEqual([
      "pico/sessions",
      "pico/tools",
    ]);
  });
});

describe("when pico/titles is off", () => {
  it.effect("session_spawn starts the child, drops the title and answers as started", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* started(R1, dir);
          const { child, result } = yield* spawnVia(models, R1, {
            prompt: "x",
            cwd: dir,
            title: "Find it",
          });
          if (child === undefined) return yield* Effect.die("no child");
          return {
            result,
            childRequest: (yield* models.next(child)).input.messages.length,
            titles: (yield* readAll(child)).filter(({ kind }) => kind === "title"),
          };
        }),
        { titles: false },
      );
      expect(seen.result).toMatchObject({ failed: false, output: { _tag: "Spawned" } });
      expect(seen.childRequest).toBe(1);
      expect(seen.titles).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("when pico/session-tools is off", () => {
  it.effect(
    "the model has neither tool, pico/sessions/spawn still starts a child, and the child's report reaches its parent",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(R1, dir);
            const parentRequest = yield* answer(models, R1, text("好"));
            yield* until(R1, runEnds(1));
            const spawned = yield* Actions.call(SessionsApi.actions.spawn, {
              prompt: "Say ok",
              cwd: dir,
              session: R1,
            });
            if (spawned._tag !== "Spawned") return yield* Effect.die(spawned._tag);
            yield* answer(models, spawned.session, text("ok"));
            yield* answer(models, R1, text("收到"));
            const parent = yield* until(R1, runEnds(2));
            return {
              tools: toolNames(parentRequest),
              reports: parent.filter(({ kind }) => kind === "input").length,
              jobs: (yield* Actions.call(JobsApi.actions.list, { session: R1 })).jobs.map(
                ({ state }) => state,
              ),
              sessions: (yield* Actions.call(TranscriptApi.actions.list, {})).length,
            };
          }),
          { sessionTools: false },
        );
        expect(seen.tools).not.toContain("session_spawn");
        expect(seen.tools).not.toContain("session_send");
        expect(seen.reports).toBe(2);
        expect(seen.jobs).toStrictEqual(["done"]);
        expect(seen.sessions).toBe(2);
      }).pipe(Effect.scoped),
  );
});

describe("the tools of pico/session-tools", () => {
  it.effect("are in the model's request once each, and the child gets the sub-agent part", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const models = yield* scriptedModels;
      const seen = yield* asUi(
        dir,
        models,
        Effect.gen(function* () {
          yield* started(R1, dir);
          const { child, request } = yield* spawnVia(models, R1, {
            prompt: "x",
            cwd: dir,
            title: "Find it",
          });
          if (child === undefined) return yield* Effect.die("no child");
          return { parent: toolNames(request), child: (yield* models.next(child)).input.system };
        }),
      );
      expect(seen.parent.filter((name) => name === "session_spawn")).toHaveLength(1);
      expect(seen.parent.filter((name) => name === "session_send")).toHaveLength(1);
      expect(seen.child).toStrictEqual([
        expect.stringMatching(/^# Sub-agent\nA parent session started you/u),
      ]);
    }).pipe(Effect.scoped),
  );
});
