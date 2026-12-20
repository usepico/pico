import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { builtInto, launchLog, processesOf } from "../../test/lifecycle-process.ts";
import { fileText, writeFile } from "../../test/runtime-process.ts";
import { updating, willBuild } from "../../test/update-process.ts";

const built = builtInto("update-plugins-test");

const lines = (text: string) => text.split("\n").filter((line) => line !== "");

describe("pico update --checkout", () => {
  it.live(
    "installs the checkout's plugins after its build passes its check: a change to them alone restarts pico on the version it runs, and an update that changes neither restarts nothing",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v1" } });
        expect((yield* run(["start"])).code).toBe(0);
        const before = status().launcher;

        const changed = yield* update;
        expect(changed.stderr).toBe("");
        expect(changed.code, changed.stderr).toBe(0);
        expect(lines(changed.stdout).at(-1)).toBe("pico restarted on dev with the new plugins");
        expect(yield* fileText(`${home}/state/plugins.json`)).toBe('{"@acme/plugin-x":"v1"}');
        const after = status();
        expect(after.running).toBe("dev");
        expect(after.launcher?.daemon?.pid).not.toBe(before?.daemon?.pid);
        expect(yield* launchLog(home)).toEqual([
          `version=dev pid=${before?.daemon?.pid} event=spawn`,
          `version=dev pid=${before?.daemon?.pid} event=ready`,
          `version=dev pid=${before?.daemon?.pid} event=exit code=0`,
          `version=dev pid=${after.launcher?.daemon?.pid} event=spawn`,
          `version=dev pid=${after.launcher?.daemon?.pid} event=ready`,
        ]);

        const same = yield* update;
        expect(same.code, same.stderr).toBe(0);
        expect(lines(same.stdout).at(-1)).toBe("pico is already at dev");
        expect(status().launcher).toEqual(after.launcher);
        expect((yield* launchLog(home)).length).toBe(5);

        yield* run(["stop"]);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v2" } });
        const stopped = yield* update;
        expect(stopped.code, stopped.stderr).toBe(0);
        expect(lines(stopped.stdout).at(-1)).toBe(
          `pico is already at dev; pico is not running for ${home}, and the next \`pico start\` loads the new plugins`,
        );
        expect(processesOf(home)).toEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "restarts pico when it runs other plugins than state/plugins.json names, as after an update stopped before its restart, though nothing changed, and then restarts nothing",
    () =>
      Effect.gen(function* () {
        const { home, run, status, checkout, update } = yield* updating(built);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v1" } });
        expect((yield* run(["start"])).code).toBe(0);
        const before = status().launcher;
        yield* writeFile(`${home}/state/plugins.json`, '{"@acme/plugin-x":"v1"}');

        const stale = yield* update;
        expect(stale.code, stale.stderr).toBe(0);
        expect(lines(stale.stdout).at(-1)).toBe("pico restarted on dev with the new plugins");
        const after = status().launcher;
        expect(after?.daemon?.pid).not.toBe(before?.daemon?.pid);

        const again = yield* update;
        expect(again.code, again.stderr).toBe(0);
        expect(lines(again.stdout).at(-1)).toBe("pico is already at dev");
        expect(status().launcher).toEqual(after);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "when a change to the plugins alone finds another version staged, restarts pico on the staged version and says so",
    () =>
      Effect.gen(function* () {
        const { root, home, binaries, run, status, checkout, update } = yield* updating(built);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v1" } });
        expect((yield* run(["start"])).code).toBe(0);
        const v1 = `${root}/v1/pico-runtime`;
        yield* writeFile(
          v1,
          `#!/bin/sh\nfor arg; do [ "$arg" = version ] && echo v1 && exit 0; done\nexec "${process.execPath}" "${import.meta.dirname}/../main.ts" "$@"\n`,
        );
        Bun.spawnSync(["chmod", "+x", v1]);
        expect(Bun.spawnSync([binaries.launcher, "stage", "--home", home, v1]).exitCode).toBe(0);

        const updated = yield* update;
        expect(updated.stderr).toBe("");
        expect(updated.code, updated.stderr).toBe(0);
        expect(lines(updated.stdout)).toContain(
          "dev is already current, but v1 is staged, so pico runs v1 when it next starts",
        );
        expect(lines(updated.stdout).at(-1)).toBe("pico restarted on v1 with the new plugins");
        expect(status()).toMatchObject({
          running: "v1",
          staged: { version: "v1" },
        });
      }).pipe(Effect.scoped),
    120_000,
  );
});
