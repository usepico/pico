import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  builtInto,
  installed,
  launcherStatus,
  launchLog,
  leftRunning,
  pico,
  processesOf,
} from "../../test/lifecycle-process.ts";
import { entries, fileText, tempDir, writeFile } from "../../test/runtime-process.ts";
import { fakeCheckout, willBuild } from "../../test/update-process.ts";

const built = builtInto("update-plugins-test");

const lines = (text: string) => text.split("\n").filter((line) => line !== "");

describe("pico update --checkout", () => {
  it.live(
    "installs the checkout's plugins after its build passes its check: a change to them alone restarts pico on the version it runs, and an update that changes neither restarts nothing",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v1" } });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const before = launcherStatus(binaries, home).launcher;
        const update = pico(binaries, root, ["--home", home, "update", "--checkout", checkout]);

        const changed = yield* update;
        expect(changed.stderr).toBe("");
        expect(changed.code).toBe(0);
        expect(lines(changed.stdout).at(-1)).toBe("pico restarted on dev with the new plugins");
        expect(yield* fileText(`${home}/state/plugins.json`)).toBe('{"@acme/plugin-x":"v1"}');
        const after = launcherStatus(binaries, home);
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
        expect(same.code).toBe(0);
        expect(lines(same.stdout).at(-1)).toBe("pico is already at dev");
        expect(launcherStatus(binaries, home).launcher).toEqual(after.launcher);
        expect((yield* launchLog(home)).length).toBe(5);

        yield* pico(binaries, root, ["--home", home, "stop"]);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v2" } });
        const stopped = yield* update;
        expect(stopped.code).toBe(0);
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
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v1" } });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const before = launcherStatus(binaries, home).launcher;
        yield* writeFile(`${home}/state/plugins.json`, '{"@acme/plugin-x":"v1"}');
        const update = pico(binaries, root, ["--home", home, "update", "--checkout", checkout]);

        const stale = yield* update;
        expect(stale.code).toBe(0);
        expect(lines(stale.stdout).at(-1)).toBe("pico restarted on dev with the new plugins");
        const after = launcherStatus(binaries, home).launcher;
        expect(after?.daemon?.pid).not.toBe(before?.daemon?.pid);

        const again = yield* update;
        expect(again.code).toBe(0);
        expect(lines(again.stdout).at(-1)).toBe("pico is already at dev");
        expect(launcherStatus(binaries, home).launcher).toEqual(after);
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "when a change to the plugins alone finds another version staged, restarts pico on the staged version and says so",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "dev", plugins: { "@acme/plugin-x": "v1" } });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const v1 = `${root}/v1/pico-runtime`;
        yield* writeFile(
          v1,
          `#!/bin/sh\nfor arg; do [ "$arg" = version ] && echo v1 && exit 0; done\nexec "${process.execPath}" "${import.meta.dirname}/../main.ts" "$@"\n`,
        );
        Bun.spawnSync(["chmod", "+x", v1]);
        expect(Bun.spawnSync([binaries.launcher, "stage", "--home", home, v1]).exitCode).toBe(0);

        const updated = yield* pico(binaries, root, [
          "--home",
          home,
          "update",
          "--checkout",
          checkout,
        ]);
        expect(updated.stderr).toBe("");
        expect(updated.code).toBe(0);
        expect(lines(updated.stdout)).toContain(
          "dev is already current, but v1 is staged, so pico runs v1 when it next starts",
        );
        expect(lines(updated.stdout).at(-1)).toBe("pico restarted on v1 with the new plugins");
        expect(launcherStatus(binaries, home)).toMatchObject({
          running: "v1",
          staged: { version: "v1" },
        });
      }).pipe(Effect.scoped),
    120_000,
  );

  it.live(
    "a plugin install that fails shows its error, stages nothing, removes its build and leaves pico running as it was",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const binaries = yield* built;
        const home = yield* installed(root, binaries);
        yield* Effect.addFinalizer(() => leftRunning(binaries, home));
        const checkout = yield* fakeCheckout(root);
        yield* willBuild(checkout, { version: "v1", pluginsFail: "no plugins/ here" });
        expect((yield* pico(binaries, root, ["--home", home, "start"])).code).toBe(0);
        const before = launcherStatus(binaries, home);
        const updated = yield* pico(binaries, root, [
          "--home",
          home,
          "update",
          "--checkout",
          checkout,
        ]);
        expect(updated.code).toBe(1);
        expect(updated.stderr).toContain(
          "no plugins/ here\npico: could not install the checkout's plugins (bun exited with code 1)\n",
        );
        expect(launcherStatus(binaries, home)).toEqual(before);
        expect(yield* entries(`${home}/cache/build`)).toEqual([]);
      }).pipe(Effect.scoped),
    120_000,
  );
});
