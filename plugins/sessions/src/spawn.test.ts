import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { LoopApi } from "@usepico/loop/api";
import { Actions } from "@usepico/kernel-api";
import {
  answer,
  asUi,
  inputsFrom,
  jobsOf,
  opus,
  R1,
  readAll,
  runEnds,
  scriptedModels,
  spawnVia,
  started,
  tempDir,
  text,
  until,
} from "../test/sessions.ts";

const subAgent =
  '# Sub-agent\nA parent session started you to do one part of its work. Messages after a [from pico/sessions] line come from the parent; the first one is its brief. Other messages come from the person using pico. Where these instructions say "the user", read "the parent session". Every reply that ends your turn reaches the parent as part of your report, so write it as the report the brief asks for. To ask the parent something, end your reply with the question. When you start a job, wait for it to end before your final reply.';

const project = (dir: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(`${dir}/project`);
    return `${dir}/project`;
  }).pipe(Effect.provide(BunFileSystem.layer));

describe("session_spawn", () => {
  it.effect(
    "answers at once with the child's id and a running job, the child works on the prompt with the parent's model and the sub-agent part, and its final reply reaches the parent as one notice that opens a run",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* project(dir);
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* TestClock.setTime(Date.UTC(2026, 0, 1));
            yield* started(R1, cwd);
            const {
              child,
              result,
              request: parentFirst,
            } = yield* spawnVia(models, R1, { prompt: "Reply with the word ok", cwd });
            if (child === undefined) return yield* Effect.die("no child");
            const listed = yield* jobsOf(R1);
            yield* answer(models, R1, text("等它的报告"));
            yield* until(R1, runEnds(1));
            const childFirst = yield* answer(models, child, text("ok"));
            const reported = yield* answer(models, R1, text("好"));
            const parent = yield* until(R1, runEnds(2));
            return {
              child,
              result,
              listed,
              childFirst: childFirst.input,
              reported: reported.input,
              parentFirst: parentFirst.input,
              parent,
              childEntries: yield* readAll(child),
              model: yield* Actions.call(LoopApi.actions.model, { session: child }),
            };
          }),
          { base: true },
        );
        const { child } = seen;
        expect(child.slice(0, 10)).toBe("01KDVDNA00");
        expect(seen.result).toMatchObject({
          failed: false,
          text: `Started session ${child}. Its report arrives as a notice when it finishes.`,
          action: "pico/sessions/spawn",
          output: { _tag: "Spawned", session: child },
        });
        const [job] = seen.listed.jobs;
        expect(seen.listed.jobs).toHaveLength(1);
        expect(job).toMatchObject({ state: "running", owner: "pico/sessions", title: child });
        expect(seen.listed.text).toContain(`running  pico/sessions "${child}"`);
        expect(seen.model).toStrictEqual({ model: opus });
        expect(seen.childFirst.model).toStrictEqual(opus);
        expect(seen.childFirst.system).toHaveLength(2);
        expect(seen.childFirst.system?.[0]).toContain(`# Environment\nWorking directory: ${cwd}`);
        expect(seen.childFirst.system?.[1]).toBe(subAgent);
        expect(seen.parentFirst.system).toHaveLength(1);
        expect(seen.childFirst.messages).toStrictEqual([
          {
            role: "user",
            parts: [{ type: "text", text: "[from pico/sessions]\nReply with the word ok" }],
          },
        ]);
        const report = `job ${job?.id} done: pico/sessions "${child}"\nSession ${child} finished 1 run since its last report.\nRun 1 final reply:\nok`;
        expect(inputsFrom(seen.parent, "pico/jobs")).toStrictEqual([
          { key: job?.id, text: report },
        ]);
        expect(inputsFrom(seen.childEntries, "pico/sessions")).toStrictEqual([
          { key: job?.id, text: "[from pico/sessions]\nReply with the word ok" },
        ]);
        expect(seen.reported.messages.at(-1)).toStrictEqual({
          role: "user",
          parts: [{ type: "text", text: `[from pico/jobs]\n${report}` }],
        });
      }).pipe(Effect.scoped),
  );
});
