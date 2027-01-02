import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { inHome } from "../test/plugin-fixtures.ts";
import { runtimeOf, sharedRelease } from "../test/release.ts";
import {
  clientOf,
  exists,
  fileText,
  spawned,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";

const shared = sharedRelease();

const started = (root: string, home: string, args: ReadonlyArray<string> = []) =>
  Effect.gen(function* () {
    const daemon = yield* spawned({
      runtime: runtimeOf(shared()),
      args: ["--home", home, "daemon", ...args],
      root,
      env: { BUN_RUNTIME_TRANSPILER_CACHE_PATH: `${home}/cache/transpiled` },
    });
    yield* daemon.ready;
    return daemon;
  });

// A daemon that a SIGTERM and a new start stand in for usepico restart.
const restarted = (
  root: string,
  home: string,
  daemon: Effect.Success<ReturnType<typeof started>>,
) =>
  Effect.gen(function* () {
    yield* daemon.signal("SIGTERM");
    expect(yield* daemon.exited).toBe(0);
    return yield* started(root, home);
  });

const call = (home: string, action: string, input: Record<string, boolean>) =>
  Effect.flatMap(clientOf(home), (client) => client.call(action, input)).pipe(
    Effect.map((outcome) => (outcome as { output: Record<string, unknown> }).output),
    Effect.scoped,
  );

const rowsOf = (home: string) =>
  Effect.map(call(home, "pico/daemon/switches", {}), (answer) => {
    const { plugins } = answer as { plugins: ReadonlyArray<Record<string, unknown>> };
    return Object.fromEntries(plugins.map((row) => [row.package, row]));
  });

const waiting = (rows: Record<string, Record<string, unknown>>) =>
  Object.values(rows)
    .filter((row) => row.enabled !== row.enabledAtStart)
    .map((row) => row.package);

const statusOf = (home: string, pkg: string) =>
  Effect.map(call(home, "pico/daemon/plugins", {}), (answer) => {
    const { plugins } = answer as { plugins: ReadonlyArray<{ package: string; status: unknown }> };
    return plugins.find((row) => row.package === pkg)?.status;
  });

const todo = "@acme/plugin-todo";
const chosen = { _tag: "Off", reason: "disabled in pico.toml", problem: false, restricted: false };

describe("pico/daemon/switch", () => {
  it.live(
    "turns three plugins off in pico.toml with the comments kept, shows each as waiting for a restart until switched back, and the next start has them off as a choice",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* inHome(home, ["todo"]);
        const file = `${home}/user/pico.toml`;
        yield* writeFile(
          file,
          '# mine\n[plugins."@usepico/titles"] # names\nenabled = true # on for the trip\n\n[plugins."@usepico/fold"]\n',
        );
        const first = yield* started(root, home);
        const before = yield* rowsOf(home);
        expect(before["@usepico/loop"]).toMatchObject({ name: "pico/loop" });
        expect(before["@usepico/loop"]?.requires).toContain("pico/models");
        expect(waiting(before)).toEqual([]);

        expect(
          yield* call(home, "pico/daemon/switch", {
            "@usepico/titles": false,
            "@usepico/fold": false,
            [todo]: false,
          }),
        ).toStrictEqual({ _tag: "Switched" });
        expect(yield* fileText(file)).toBe(
          `# mine\n[plugins."@usepico/titles"] # names\nenabled = false # on for the trip\n\n[plugins."@usepico/fold"]\nenabled = false\n\n[plugins."${todo}"]\nenabled = false\n`,
        );
        expect(waiting(yield* rowsOf(home))).toEqual([todo, "@usepico/fold", "@usepico/titles"]);
        yield* call(home, "pico/daemon/switch", {
          "@usepico/titles": true,
          "@usepico/fold": true,
          [todo]: true,
        });
        expect(waiting(yield* rowsOf(home))).toEqual([]);
        yield* call(home, "pico/daemon/switch", {
          "@usepico/titles": false,
          "@usepico/fold": false,
          [todo]: false,
        });

        yield* restarted(root, home, first);
        expect(yield* statusOf(home, "@usepico/fold")).toStrictEqual(chosen);
        expect(yield* statusOf(home, "@usepico/titles")).toStrictEqual(chosen);
        expect(yield* statusOf(home, todo)).toStrictEqual(chosen);
        const after = yield* rowsOf(home);
        expect(waiting(after)).toEqual([]);
        expect(after["@usepico/fold"]).toMatchObject({
          name: "pico/fold",
          requires: null,
          enabled: false,
          enabledAtStart: false,
          description: "Shortens what later requests send and keeps notes the model can search.",
        });
        expect(after[todo]).toMatchObject({ name: null, requires: null, description: null });
        expect(after["@usepico/daemon"]?.description).toBe(
          "Restarts pico and turns plugins on and off in pico.toml.",
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "creates pico.toml in a home without one, which the next start honors, and turns pico/server off like any other plugin",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const first = yield* started(root, home);
        expect(yield* call(home, "pico/daemon/switch", { "@usepico/titles": false })).toStrictEqual(
          {
            _tag: "Switched",
          },
        );
        expect(yield* fileText(`${home}/user/pico.toml`)).toBe(
          '[plugins."@usepico/titles"]\nenabled = false\n',
        );
        expect(yield* call(home, "pico/daemon/switch", { "@usepico/server": false })).toStrictEqual(
          {
            _tag: "Switched",
          },
        );
        expect(yield* fileText(`${home}/user/pico.toml`)).toBe(
          '[plugins."@usepico/titles"]\nenabled = false\n\n[plugins."@usepico/server"]\nenabled = false\n',
        );
        yield* first.signal("SIGTERM");
        yield* first.exited;
        const second = yield* started(root, home);
        expect(second.stdout()).toContain("@usepico/titles");
        expect(second.stdout()).toMatch(
          /@usepico\/server +pico\/server +off {2}disabled in pico.toml/u,
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.live(
    "refuses a package no plugin has, an enabled written as a dotted key and a pico.toml that does not parse, each with its reason and pico.toml as it was",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const file = `${home}/user/pico.toml`;
        yield* writeFile(file, 'plugins."@usepico/fold".enabled = true\n');
        yield* started(root, home);
        const refused = (changes: Record<string, boolean>) =>
          call(home, "pico/daemon/switch", changes);
        expect(yield* refused({ "@usepico/titles": false, "@usepico/fold": false })).toStrictEqual({
          _tag: "Refused",
          message: `cannot change enabled for "@usepico/fold" in ${file}; edit the file by hand`,
        });
        expect(yield* refused({ "@acme/nothing": false })).toStrictEqual({
          _tag: "Refused",
          message: 'no plugin has the package "@acme/nothing"',
        });
        expect(yield* fileText(file)).toBe('plugins."@usepico/fold".enabled = true\n');
        yield* writeFile(file, "[plugins\n");
        const broken = yield* refused({ "@usepico/titles": false });
        expect(broken).toMatchObject({ _tag: "Refused" });
        expect(String(broken.message)).toContain(`failed to parse ${file}`);
        expect(yield* call(home, "pico/daemon/switches", {})).toMatchObject({ _tag: "Unreadable" });
        expect(yield* fileText(file)).toBe("[plugins\n");
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "still switches a user plugin in a restricted start, and the next start honors it",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* inHome(home, ["todo"]);
        const first = yield* started(root, home, ["--restricted"]);
        expect(yield* call(home, "pico/daemon/switch", { [todo]: false })).toStrictEqual({
          _tag: "Switched",
        });
        expect(yield* exists(`${home}/user/pico.toml`)).toBe(true);
        expect(waiting(yield* rowsOf(home))).toEqual([todo]);
        yield* restarted(root, home, first);
        expect(yield* statusOf(home, todo)).toStrictEqual(chosen);
      }).pipe(Effect.scoped),
    120_000,
  );
});
