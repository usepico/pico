import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";

const processes = () =>
  Bun.spawnSync(["ps", "-A", "-o", "pid=,pgid=,command="])
    .stdout.toString()
    .split("\n")
    .flatMap((line) => {
      const [pid, pgid, ...command] = line.trim().split(/\s+/u);
      return pid === undefined
        ? []
        : [{ pid: Number(pid), pgid: Number(pgid), command: command.join(" ") }];
    });

const leaderOf = (userData: string) =>
  processes().find(
    (each) => each.pid === each.pgid && each.command.includes(`--user-data-dir=${userData}`),
  )?.pid;

const groupOf = (leader: number) =>
  processes()
    .filter((each) => each.pgid === leader)
    .map((each) => each.pid);

const untilLine = async (stream: ReadableStream<Uint8Array>, line: string) => {
  let text = "";
  for await (const chunk of stream) {
    text += new TextDecoder().decode(chunk);
    if (text.includes(line)) return;
  }
  throw new Error(`the owner ended without printing ${line.trim()}`);
};

layer(BuiltApp.layer, { excludeTestServices: true, timeout: "2 minutes" })(
  "an Electron that a test process opened",
  (it) => {
    it.effect(
      "is gone within 5 s of the test process being killed, also while its main thread is stuck",
      () =>
        Effect.gen(function* () {
          const dir = yield* BuiltApp;
          const home = yield* tempDir;
          const userData = yield* tempDir;
          const owner = yield* Effect.acquireRelease(
            Effect.sync(() =>
              Bun.spawn(
                [
                  process.execPath,
                  `${import.meta.dirname}/../test/leak-owner.ts`,
                  dir,
                  home,
                  userData,
                ],
                { stdout: "pipe", stderr: "inherit" },
              ),
            ),
            (owner) =>
              Effect.gen(function* () {
                if (owner.exitCode === null) owner.kill("SIGKILL");
                yield* Effect.promise(() => owner.exited);
                const leader = leaderOf(userData);
                if (leader !== undefined) process.kill(-leader, "SIGKILL");
              }),
          );
          yield* Effect.promise(() => untilLine(owner.stdout, "stuck\n")).pipe(
            Effect.timeout("45 seconds"),
          );
          const leader = leaderOf(userData);
          expect(leader).toBeDefined();
          owner.kill("SIGKILL");
          yield* Effect.promise(() => owner.exited);
          yield* Effect.sleep("5 seconds");
          expect(groupOf(leader ?? 0)).toEqual([]);
        }).pipe(Effect.scoped),
      90_000,
    );
  },
);
