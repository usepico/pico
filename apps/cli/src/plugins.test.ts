import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { daemonDouble } from "../test/daemon-double.ts";
import { daemonOn, homeWith, parsedJson, ran } from "../test/processes.ts";

describe("pico-agent plugins", () => {
  it.live(
    "status lists each plugin on or off, the boot warnings and whether a restart is pending; enable and disable write pico.toml; --json prints each action's output",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* Effect.promise(() =>
          Bun.write(`${home.home}/user/pico.toml`, '[plugins."acme/notes"]\nenabled = false\n'),
        );
        yield* daemonOn(home);
        const plugins = (...args: ReadonlyArray<string>) =>
          ran(home.root, ["plugins", ...args, "--home", home.home]);
        expect(yield* plugins("status")).toStrictEqual({
          code: 0,
          stdout: [
            "pico/config   on   host",
            "pico/plugins  on   host",
            `test/smoke    on   ${home.home}/user/plugins/smoke`,
            "warning: pico.toml has a table for acme/notes, and no plugin has that id",
            "restart pending: no",
            "",
          ].join("\n"),
          stderr: "",
        });

        expect(yield* plugins("disable", "test/smoke")).toStrictEqual({
          code: 0,
          stdout:
            "wrote enabled = false for test/smoke in pico.toml; it takes effect when the daemon restarts\n",
          stderr: "",
        });
        expect(
          yield* Effect.promise(() => Bun.file(`${home.home}/user/pico.toml`).text()),
        ).toContain('[plugins."test/smoke"]\nenabled = false\n');
        const status = yield* plugins("status", "--json");
        expect(status.code).toBe(0);
        expect(parsedJson(status.stdout)).toMatchObject({
          plugins: [
            { _tag: "Host", id: "pico/config", status: { _tag: "On" } },
            { _tag: "Host", id: "pico/plugins", status: { _tag: "On" } },
            { _tag: "Directory", id: "test/smoke", status: { _tag: "On" } },
          ],
          warnings: [{ _tag: "UnknownPlugin", id: "acme/notes", unloaded: [] }],
          restartPending: true,
        });
        expect((yield* plugins("status")).stdout).toContain("restart pending: yes");

        const enabled = yield* plugins("enable", "test/smoke", "--json");
        expect(enabled.code).toBe(0);
        expect(parsedJson(enabled.stdout)).toMatchObject({ _tag: "Written" });
        expect(
          yield* Effect.promise(() => Bun.file(`${home.home}/user/pico.toml`).text()),
        ).toContain('[plugins."test/smoke"]\nenabled = true\n');
        expect(yield* plugins("enable", "acme/notes")).toMatchObject({ code: 1, stdout: "" });
      }),
    60_000,
  );

  it.live(
    "status shows why a plugin is off",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        yield* Effect.promise(() =>
          Bun.write(`${home.home}/user/pico.toml`, '[plugins."test/smoke"]\nenabled = false\n'),
        );
        yield* daemonOn(home);
        expect(
          (yield* ran(home.root, ["plugins", "status", "--home", home.home])).stdout,
        ).toContain(
          `test/smoke    off  ${home.home}/user/plugins/smoke\n  disabled in pico.toml\n`,
        );
      }),
    60_000,
  );

  it.live(
    "enable and disable exit 1 with conflict: on stderr when pico.toml changed under the write, and --json still prints the output",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        yield* daemonDouble(home.home, {
          answer: Effect.succeed({ _tag: "Success", output: { _tag: "Conflict", revision: "r2" } }),
        });
        const conflict =
          "conflict: pico.toml changed while the daemon wrote it, so nothing was written; run it again\n";
        expect(
          yield* ran(home.root, ["plugins", "enable", "acme/notes", "--home", home.home]),
        ).toStrictEqual({ code: 1, stdout: "", stderr: conflict });
        expect(
          yield* ran(home.root, [
            "plugins",
            "disable",
            "acme/notes",
            "--json",
            "--home",
            home.home,
          ]),
        ).toStrictEqual({
          code: 1,
          stdout: '{\n  "_tag": "Conflict",\n  "revision": "r2"\n}\n',
          stderr: conflict,
        });
      }),
    60_000,
  );
});
