import * as Effect from "effect/Effect";
import { agent, daemonMain, ran, spawned, until } from "./processes.ts";

export const checkout = `${import.meta.dirname}/../../..`;

// Each cargo build copies the binary to target/release again, even when nothing changed, so a
// build in one test file would pull the binary from under a test that runs it in another. The
// tests therefore run the binary that bun run build:supervisor made, as shipyard's setup does.
export const supervisorBinary = Effect.promise(async () => {
  const binary = `${checkout}/target/release/pico-supervisor`;
  if (!(await Bun.file(binary).exists()))
    throw new Error(`${binary} does not exist; run bun run build:supervisor first`);
  return binary;
});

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
    const calls = Effect.promise(() => Bun.file(`${state}/calls`).text());
    const job = (label: string, fields: string) =>
      Effect.promise(() => Bun.write(`${state}/jobs/${label}.json`, `{"plist":""${fields}}`));
    return {
      env: { PATH: `${root}/bin:${Bun.env["PATH"] ?? ""}`, FAKE_LAUNCHD: state },
      calls,
      changes: Effect.map(calls, (text) =>
        text.split("\n").filter((line) => line !== "" && !line.startsWith("print ")),
      ),
      refuse: Effect.promise(() => Bun.write(`${state}/refuse`, "")),
      hang: Effect.promise(() => Bun.write(`${state}/hang`, "")),
      hideOnce: Effect.promise(() => Bun.write(`${state}/hide-once`, "")),
      loadedNotRunning: (label: string) => job(label, ""),
      loadedRunning: (label: string, pid: number) => job(label, `,"pid":${pid},"runs":1`),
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
  options: {
    readonly flags?: ReadonlyArray<string>;
    readonly until?: RegExp;
    readonly daemon?: string;
  } = {},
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
        options.daemon ?? daemonMain,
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
