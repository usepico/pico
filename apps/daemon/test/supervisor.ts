import * as Effect from "effect/Effect";
import { supervisorStatus } from "@pico/protocol";
import { platform, until } from "./daemon-process.ts";

const binary = `${import.meta.dirname}/../../../target/release/pico-supervisor`;
const main = `${import.meta.dirname}/../src/main.ts`;

// The supervisor keeps the daemon in its process group, so the release kills the whole group.
export const supervisorOn = (home: string) =>
  Effect.gen(function* () {
    if (!(yield* Effect.promise(() => Bun.file(binary).exists())))
      return yield* Effect.die(new Error(`${binary} does not exist; run bun run build:supervisor`));
    const supervisor = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.spawn(
          [
            binary,
            "run",
            "--home",
            home,
            "--",
            process.execPath,
            "--no-install",
            main,
            "--home",
            home,
          ],
          {
            cwd: Bun.env.TMPDIR ?? "/tmp",
            stdout: "ignore",
            stderr: "ignore",
            env: { ...Bun.env, HOME: Bun.env.TMPDIR ?? "/tmp" },
            detached: true,
          },
        ),
      ),
      (child) =>
        Effect.promise(() => {
          for (const signal of ["SIGCONT", "SIGKILL"] as const)
            try {
              process.kill(-child.pid, signal);
            } catch {}
          return child.exited;
        }),
    );
    const status = supervisorStatus(home).pipe(Effect.provide(platform));
    yield* until(
      Effect.map(
        Effect.option(status),
        (answer) => answer._tag === "Some" && answer.value.state === "up",
      ),
      "the supervised daemon to be up",
    );
    return { pid: supervisor.pid, status: Effect.orDie(status) };
  });
