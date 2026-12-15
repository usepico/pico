import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { JobsApi } from "@pico/plugin-jobs/api";
import {
  answer,
  asUi,
  calls,
  commandDirs,
  fileText,
  groupPids,
  nextRequest,
  notices,
  reply,
  S1,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
} from "../test/shell.ts";

describe("cancel", () => {
  it.live(
    "cancelling a command's job kills its process group, ends the job as cancelled, and sends one report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            yield* started(cwd);
            yield* answer(models, calls("bash", { command: "echo begun; sleep 100 & sleep 100" }));
            const running = yield* nextRequest(models);
            const [command] = yield* commandDirs(dir);
            const job = command?.path.split("/").at(-1) ?? "";
            const before = yield* groupPids(command?.pgid ?? 0);
            yield* reply(running, calls("cancel", { job }, "call_2"));
            const after = yield* nextRequest(models);
            const left = yield* groupPids(command?.pgid ?? 0);
            yield* reply(after, text("好"));
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            yield* Effect.sleep("2 seconds");
            const entries = yield* until(S1, (all) => notices(all).length > 0);
            return { command, job, before, left, listed, entries };
          }),
        );
        const log = `${seen.command?.path}/out`;
        expect(seen.before.length).toBeGreaterThanOrEqual(4);
        expect(seen.left).toStrictEqual([]);
        expect(seen.listed.jobs.map(({ id, state }) => ({ id, state }))).toStrictEqual([
          { id: seen.job, state: "cancelled" },
        ]);
        expect(yield* fileText(`${seen.command?.path}/exit`)).toBe("killed cancelled\n");
        expect(notices(seen.entries).map(({ data }) => data)).toStrictEqual([
          {
            from: "pico/jobs",
            notice: true,
            text: `job ${seen.job} cancelled: pico/shell "echo begun; sleep 100 & sleep 100"\nbegun\n[killed: cancelled]\n[output: ${log}]`,
          },
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );
});
