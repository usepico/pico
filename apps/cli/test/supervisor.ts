import * as Effect from "effect/Effect";
import { agent, daemonMain, ran, spawned, until } from "./processes.ts";

export const checkout = `${import.meta.dirname}/../../..`;

let built: Promise<string> | undefined;

// Every test file that runs the supervisor builds it once; cargo's lock serializes the builds.
export const supervisorBinary = Effect.promise(
  () =>
    (built ??= (async () => {
      const cargo = Bun.spawn(
        ["cargo", "build", "--release", "--locked", "-p", "pico-supervisor"],
        {
          cwd: checkout,
          stdout: "ignore",
          stderr: "pipe",
        },
      );
      if ((await cargo.exited) !== 0)
        throw new Error(`cargo build failed: ${await new Response(cargo.stderr).text()}`);
      return `${checkout}/target/release/pico-supervisor`;
    })()),
);

type Home = { readonly root: string; readonly home: string };

// launchctl on PATH is test/fake-launchctl.ts, so no command a test runs reaches the real launchd.
// Every process it launched is killed with its group when the test ends.
export const fakeLaunchd = (root: string) =>
  Effect.gen(function* () {
    const state = `${root}/launchd`;
    const shim = `${root}/bin/launchctl`;
    yield* Effect.promise(async () => {
      await Bun.write(`${state}/calls`, "");
      await Bun.write(`${state}/pids/.made`, "");
      await Bun.write(
        shim,
        `#!/bin/sh\nexec "${process.execPath}" "${import.meta.dirname}/fake-launchctl.ts" "$@"\n`,
      );
      await Bun.spawn(["chmod", "755", shim]).exited;
    });
    yield* Effect.addFinalizer(() =>
      Effect.promise(() => Array.fromAsync(new Bun.Glob("*").scan(`${state}/pids`))).pipe(
        Effect.flatMap((pids) =>
          Effect.forEach(pids, (pid) =>
            Effect.ignore(Effect.try(() => process.kill(-Number(pid), "SIGKILL"))),
          ),
        ),
      ),
    );
    return {
      env: { PATH: `${root}/bin:${Bun.env["PATH"] ?? ""}`, FAKE_LAUNCHD: state },
      calls: Effect.promise(() => Bun.file(`${state}/calls`).text()),
      refuse: Effect.promise(() => Bun.write(`${state}/refuse`, "")),
    };
  });

export const runIn = (home: Home, env: Readonly<Record<string, string>>) => ({
  run: (...args: ReadonlyArray<string>) =>
    ran(home.root, ["daemon", ...args, "--home", home.home], env),
  agent: (...args: ReadonlyArray<string>) =>
    agent(home.root, ["daemon", ...args, "--home", home.home], env),
});

export const statusOf = (home: Home, env: Readonly<Record<string, string>>) =>
  Effect.map(runIn(home, env).run("status"), ({ stdout }) => stdout);

export const supervisorOn = (
  home: Home,
  env: Readonly<Record<string, string>>,
  options: { readonly flags?: ReadonlyArray<string>; readonly until?: RegExp } = {},
) =>
  Effect.gen(function* () {
    const binary = yield* supervisorBinary;
    const supervisor = yield* spawned(
      [
        binary,
        "run",
        "--home",
        home.home,
        ...(options.flags ?? []),
        "--",
        process.execPath,
        "--no-install",
        daemonMain,
        "--home",
        home.home,
      ],
      home.root,
    );
    const wanted = options.until ?? /^daemon: up, /mu;
    yield* until(
      Effect.map(statusOf(home, env), (status) => wanted.test(status)),
      `${wanted.source} in the supervisor's status`,
    );
    return supervisor;
  });

export const daemonPid = (status: string) => Number(/^daemon: up, pid (\d+),/mu.exec(status)?.[1]);
