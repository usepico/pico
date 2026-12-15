import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/kernel-api";
import { JobsApi } from "@pico/plugin-jobs/api";
import { ShellApi } from "@pico/plugin-shell/api";
import {
  asUi,
  commandDirs,
  create,
  groupPids,
  lostStart,
  notices,
  S1,
  scriptedModels,
  tempDir,
  until,
} from "../test/shell.ts";

describe("moving a command to the background", () => {
  it.live(
    "starts its job again when the answer to the first start is lost, keeps the command running, and the job ends with one report",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            const from = yield* Clock.currentTimeMillis;
            const result = yield* Actions.call(ShellApi.actions.run, {
              command: "sleep 40; echo late",
              cwd,
              session: S1,
            });
            const millis = (yield* Clock.currentTimeMillis) - from;
            const [command] = yield* commandDirs(dir);
            const alive = yield* groupPids(command?.pgid ?? 0);
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            yield* until(S1, (all) => notices(all).length > 0);
            yield* Effect.sleep("2 seconds");
            return { result, millis, alive, listed, entries: yield* until(S1, () => true) };
          }),
          { jobs: lostStart(1) },
        );
        const [command] = yield* commandDirs(dir);
        const job = command?.path.split("/").at(-1) ?? "";
        expect(seen.result).toMatchObject({ _tag: "Running", job });
        expect(seen.millis).toBeGreaterThanOrEqual(34_000);
        expect(seen.millis).toBeLessThan(40_000);
        expect(seen.alive.length).toBeGreaterThan(0);
        expect(seen.listed.jobs.map(({ id, state }) => ({ id, state }))).toStrictEqual([
          { id: job, state: "running" },
        ]);
        expect(notices(seen.entries).map(({ data }) => data)).toStrictEqual([
          {
            from: "pico/jobs",
            notice: true,
            text: `job ${job} done: pico/shell "sleep 40; echo late"\nlate\n[exit code 0]\n[output: ${command?.path}/out]`,
          },
        ]);
      }).pipe(Effect.scoped),
    60_000,
  );
});
