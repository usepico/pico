import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Plugins } from "@pico/host/api";
import { daemonDouble } from "../test/daemon-double.ts";
import { daemonOn, homeWith, parsedJson, ran } from "../test/processes.ts";
import { modelsOffStatus } from "../test/models-off.ts";

type Listed = typeof Plugins.actions.list.output.Encoded;
type OffReason = Extract<Listed["plugins"][number]["status"], { readonly _tag: "Off" }>["reason"];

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
            "pico/daemon   on   builtin",
            "pico/pico     off  builtin",
            "  off by default",
            ...modelsOffStatus,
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
            { _tag: "Builtin", id: "pico/daemon", status: { _tag: "On" } },
            {
              _tag: "Builtin",
              id: "pico/pico",
              status: { _tag: "Off", reason: { _tag: "Disabled", by: "Default" } },
            },
            {
              _tag: "Builtin",
              id: "pico/models",
              status: { _tag: "Off", reason: { _tag: "BadSettings" } },
            },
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
    "status shows why a plugin is off for each reason a daemon gives within a test, and each boot warning",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([
          "smoke",
          "idle",
          "strict",
          "broken",
          "failing",
          "needy",
          "config",
          "daemon",
        ]);
        yield* Effect.promise(() =>
          Bun.write(
            `${home.home}/user/pico.toml`,
            [
              'colour = "red"',
              '[plugins."test/smoke"]',
              "enabled = false",
              '[plugins."test/strict"]',
              'limit = "many"',
              '[plugins."acme/broken"]',
              '[plugins."pico/config"]',
              "enabled = false",
              "",
            ].join("\n"),
          ),
        );
        yield* daemonOn(home);
        const dir = (name: string) => `${home.home}/user/plugins/${name}`;
        const status = yield* ran(home.root, ["plugins", "status", "--home", home.home]);
        expect({
          ...status,
          stdout: status.stdout.replace(/ imported from \S+\n/u, " imported from <file>\n"),
        }).toStrictEqual({
          code: 0,
          stdout: [
            "pico/config   on   host",
            "pico/plugins  on   host",
            "pico/daemon   on   builtin",
            "pico/pico     off  builtin",
            "  off by default",
            ...modelsOffStatus,
            `(no id)       off  ${dir("broken")}`,
            "  broken: its src/index.ts failed to import: Cannot find package 'a-package-no-home-has' imported from <file>",
            `acme/config   off  ${dir("config")}`,
            "  skipped: the host's plugin pico/config is also named config",
            `pico/daemon   off  ${dir("daemon")}`,
            "  skipped: the builtin pico/daemon has the same id",
            `test/failing  off  ${dir("failing")}`,
            "  setup failed: the notes database is locked",
            `test/idle     off  ${dir("idle")}`,
            "  off by default",
            `test/needy    off  ${dir("needy")}`,
            "  requires test/absent, which is off",
            `test/smoke    off  ${dir("smoke")}`,
            "  disabled in pico.toml",
            `test/strict   off  ${dir("strict")}`,
            "  bad settings: Expected number",
            '  at ["limit"]',
            "warning: pico.toml has the top-level key colour, which pico does not read",
            `warning: pico.toml has a table for acme/broken, and no plugin has that id; ${dir("broken")} did not load`,
            "warning: pico.toml's table for pico/config is ignored, because the host keeps it on",
            "restart pending: no",
            "",
          ].join("\n"),
          stderr: "",
        });
      }),
    60_000,
  );

  it.live(
    "status shows a builtin plugin, one whose setup timed out, one that requires two plugins and ones that clash with two plugins, which a test's daemon cannot give",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const list: typeof Plugins.actions.list.output.Encoded = {
          plugins: [
            { _tag: "Builtin", id: "acme/notes", status: { _tag: "On" } },
            {
              _tag: "Directory",
              dir: "/home/user/plugins/slow",
              id: "acme/slow",
              status: { _tag: "Off", reason: { _tag: "SetupTimedOut", after: 60_000 } },
            },
            {
              _tag: "Directory",
              dir: "/home/user/plugins/digest",
              id: "acme/digest",
              status: {
                _tag: "Off",
                reason: { _tag: "Requires", plugins: ["acme/mail", "acme/feeds"] },
              },
            },
            {
              _tag: "Directory",
              dir: "/home/user/plugins/mail",
              id: "acme/mail",
              status: {
                _tag: "Off",
                reason: {
                  _tag: "SharedName",
                  name: "mail",
                  plugins: [
                    { _tag: "Builtin", id: "pico/mail" },
                    { _tag: "Directory", id: "beta/mail", dir: "/opt/plugins/mail" },
                  ],
                },
              },
            },
            {
              _tag: "Directory",
              dir: "/home/user/plugins/feeds",
              id: "acme/feeds",
              status: {
                _tag: "Off",
                reason: {
                  _tag: "DuplicateId",
                  plugins: [
                    { _tag: "Host", id: "acme/feeds" },
                    { _tag: "Directory", id: "acme/feeds", dir: "/opt/plugins/feeds" },
                  ],
                },
              },
            },
          ],
          warnings: [],
          restartPending: true,
        };
        yield* daemonDouble(home.home, {
          answer: Effect.succeed({ _tag: "Success", output: list }),
        });
        expect(yield* ran(home.root, ["plugins", "status", "--home", home.home])).toStrictEqual({
          code: 0,
          stdout: [
            "acme/notes   on   builtin",
            "acme/slow    off  /home/user/plugins/slow",
            "  its setup took longer than 60000 ms",
            "acme/digest  off  /home/user/plugins/digest",
            "  requires acme/mail, acme/feeds, which are off",
            "acme/mail    off  /home/user/plugins/mail",
            "  skipped: the builtin pico/mail and the plugin in /opt/plugins/mail are also named mail",
            "acme/feeds   off  /home/user/plugins/feeds",
            "  skipped: the host's plugin acme/feeds and the plugin in /opt/plugins/feeds have the same id",
            "restart pending: yes, pico.toml changed since the daemon started",
            "",
          ].join("\n"),
          stderr: "",
        });
      }),
    60_000,
  );

  it.live(
    "status shows each conflict that turned a plugin off, naming the other plugins as builtins, plugins of the host or directories by the plugin each id started",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith([]);
        const off = (dir: string, id: string, reason: OffReason) => ({
          _tag: "Directory" as const,
          dir: `/home/user/plugins/${dir}`,
          id,
          status: { _tag: "Off" as const, reason },
        });
        const list = {
          plugins: [
            { _tag: "Host", id: "pico/plugins", status: { _tag: "On" } },
            { _tag: "Builtin", id: "pico/daemon", status: { _tag: "On" } },
            off("daemon", "pico/daemon", {
              _tag: "DuplicateId",
              plugins: [{ _tag: "Builtin", id: "pico/daemon" }],
            }),
            off("thief", "acme/thief", {
              _tag: "DuplicateAction",
              action: "daemon_status",
              plugins: ["pico/daemon"],
            }),
            off("lister", "acme/lister", {
              _tag: "DuplicateAction",
              action: "plugins_list",
              plugins: ["pico/plugins"],
            }),
            off("one", "acme/one", {
              _tag: "DuplicateAction",
              action: "read",
              plugins: ["acme/two", "acme/three"],
            }),
            off("two-old", "acme/two", { _tag: "Broken", message: "its directory is not two" }),
            off("two", "acme/two", { _tag: "DuplicateAction", action: "read", plugins: [] }),
            off("three", "acme/three", {
              _tag: "DuplicateProvider",
              provider: "model",
              plugins: ["acme/two"],
            }),
            off("four", "acme/four", {
              _tag: "DuplicateProvider",
              provider: "model",
              plugins: ["acme/two", "acme/three"],
            }),
            off("five", "acme/five", { _tag: "DuplicateProvider", provider: "own", plugins: [] }),
            off("lost", "acme/lost", {
              _tag: "DuplicateProvider",
              provider: "model",
              plugins: ["acme/gone"],
            }),
            off("ping", "acme/ping", {
              _tag: "RequiresCycle",
              plugins: ["acme/pong", "acme/pang"],
            }),
            off("loop", "acme/loop", { _tag: "RequiresCycle", plugins: [] }),
            off("pusher", "acme/pusher", {
              _tag: "HookOrder",
              hook: "action.call",
              conflict: "wildcard",
              plugins: ["pico/daemon"],
            }),
            off("tangle", "acme/tangle", {
              _tag: "HookOrder",
              hook: "context",
              conflict: "cycle",
              plugins: ["acme/two", "acme/three"],
            }),
            off("knot", "acme/knot", {
              _tag: "HookOrder",
              hook: "action.call",
              conflict: "cycle",
              plugins: [],
            }),
          ],
          warnings: [],
          restartPending: false,
        } satisfies Listed;
        yield* daemonDouble(home.home, {
          answer: Effect.succeed({ _tag: "Success", output: list }),
        });
        const status = yield* ran(home.root, ["plugins", "status", "--home", home.home]);
        expect(status.stdout.split("\n").filter((line) => line.startsWith("  "))).toStrictEqual([
          "  skipped: the builtin pico/daemon has the same id",
          "  skipped: the builtin pico/daemon also defines the action daemon_status",
          "  skipped: the host's plugin pico/plugins also defines the action plugins_list",
          "  skipped: the plugin in /home/user/plugins/two and the plugin in /home/user/plugins/three also define the action read",
          "  broken: its directory is not two",
          "  skipped: it defines the action read more than once",
          "  skipped: the plugin in /home/user/plugins/two also registers the provider model",
          "  skipped: the plugin in /home/user/plugins/two and the plugin in /home/user/plugins/three also register the provider model",
          "  skipped: it registers the provider own more than once",
          "  skipped: acme/gone also registers the provider model",
          "  skipped: it requires acme/pong, which requires acme/pang, which requires it",
          "  skipped: it requires itself",
          '  skipped: its action.call handlers and those of the builtin pico/daemon ask for an order that before: "*" or after: "*" contradicts',
          "  skipped: its context.init and context.entry handlers and those of the plugin in /home/user/plugins/two and the plugin in /home/user/plugins/three order each other in a cycle",
          "  skipped: its action.call handlers order each other in a cycle",
        ]);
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
          "conflict: nothing was written: pico.toml changed while the daemon wrote it; run it again\n";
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
