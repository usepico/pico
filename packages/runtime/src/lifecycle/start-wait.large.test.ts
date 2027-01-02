import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { spawned, tempDir, writeFile } from "../../test/runtime-process.ts";

// `usepico start` against a stub pico-launcher whose status the test writes while start waits. The
// wait is two minutes, so the three cases run side by side and share the wait.
describe("how long usepico start waits for the daemon", () => {
  const failed = {
    restricted: false,
    at: "2027-01-01T00:00:00.000Z",
    ended: "exited with code 1 before it was ready",
    code: 1,
    lines: [],
  };

  type Shown = {
    readonly pid?: "LOOK";
    readonly ready?: boolean;
    readonly staged?: ReadonlyArray<object> | null;
    readonly launcherFailures?: ReadonlyArray<object>;
  };

  // A home whose launcher shows the status in status.json, where LOOK is the number of looks so far.
  const waiting = Effect.gen(function* () {
    const root = yield* tempDir;
    const launcher = `${root}/pico-launcher`;
    yield* writeFile(
      launcher,
      `#!/bin/sh
echo >> "${root}/looks"
sed "s/LOOK/$(wc -l < "${root}/looks" | tr -d ' ')/" "${root}/status.json"
`,
    );
    Bun.spawnSync(["chmod", "+x", launcher]);
    const show = (shown: Shown) =>
      writeFile(
        `${root}/status.json`,
        JSON.stringify({
          current: "v1",
          previous: null,
          staged: shown.staged == null ? null : { version: "v2", failures: shown.staged },
          running: "v1",
          launcher: {
            pid: shown.pid ?? 7,
            daemon: shown.ready === true ? { pid: 8, ready: true } : null,
            failures: shown.launcherFailures ?? [],
            stopping: false,
          },
          exited: null,
        }).replace('"LOOK"', "LOOK"),
      );
    return { root, launcher, show };
  });

  const started = (root: string, launcher: string) =>
    spawned({
      args: ["--home", `${root}/home`, "start"],
      root,
      env: { PICO_LAUNCHER: launcher },
    });

  it.live(
    "goes on past two minutes while starts keep failing, ends with exit 1 once the restricted start of the current version failed, and ends after two minutes when a new launcher takes the home on every look and nothing starts",
    () =>
      Effect.gen(function* () {
        const extended = yield* waiting;
        const restricted = yield* waiting;
        const churning = yield* waiting;
        yield* extended.show({ staged: [] });
        yield* restricted.show({
          launcherFailures: [failed, failed, { ...failed, restricted: true }],
        });
        yield* churning.show({ pid: "LOOK" });
        const extendedStart = yield* started(extended.root, extended.launcher);
        const restrictedStart = yield* started(restricted.root, restricted.launcher);
        const churningStart = yield* started(churning.root, churning.launcher);

        expect(yield* Effect.timeout(restrictedStart.exited, "20 seconds")).toBe(1);
        expect(restrictedStart.stderr()).toContain("not even restricted");
        yield* Effect.sleep("100 seconds");
        expect([extendedStart.exitCode(), churningStart.exitCode()]).toEqual([null, null]);
        yield* extended.show({ staged: [failed] });
        expect(yield* Effect.timeout(churningStart.exited, "40 seconds")).toBe(1);
        expect(churningStart.stderr()).toContain("not ready within");
        yield* Effect.sleep("5 seconds");
        expect(extendedStart.exitCode()).toBeNull();
        yield* extended.show({ staged: [failed], ready: true });
        expect(yield* Effect.timeout(extendedStart.exited, "20 seconds")).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );
});
