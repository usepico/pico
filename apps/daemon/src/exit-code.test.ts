import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { connect } from "@pico/protocol";
import { daemonFileOf, exists, homeWith, spawned } from "../test/daemon-process.ts";

const failedBoot = (args: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const daemon = yield* spawned("shortIdle", args);
    const code = yield* daemon.exited;
    return {
      code,
      ready: daemon.stdout().includes("pico-daemon ready"),
      stderr: daemon.stderr(),
    };
  });

describe("pico-daemon's exit code for a failed boot", () => {
  it.live(
    "is 78 when the user's files must change: pico.toml does not parse",
    () =>
      Effect.gen(function* () {
        const unparsed = yield* homeWith();
        yield* Effect.promise(() => Bun.write(`${unparsed}/user/pico.toml`, "[plugins\n"));
        const config = yield* failedBoot(["--home", unparsed]);
        expect(config).toMatchObject({ code: 78, ready: false });
        expect(config.stderr).toMatch(/^pico-daemon: .*pico\.toml/mu);
        expect(yield* exists(`${unparsed}/state/daemon.json`)).toBe(false);
      }),
    60_000,
  );

  it.live(
    "is not reached when a plugin directory has the id or the name of a builtin or a plugin of the host: the daemon boots with that directory off",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["config", "daemon"]);
        const daemon = yield* spawned("shortIdle", ["--home", home]);
        yield* daemon.ready;
        const client = yield* connect(yield* daemonFileOf(home));
        const listed = yield* client.Call({ action: "plugins_list", input: {} });
        expect(listed).toMatchObject({
          _tag: "Success",
          output: {
            plugins: [
              { _tag: "Host", id: "pico/config", status: { _tag: "On" } },
              { _tag: "Host", id: "pico/plugins", status: { _tag: "On" } },
              { _tag: "Builtin", id: "pico/daemon", status: { _tag: "On" } },
              { _tag: "Builtin", id: "pico/pico" },
              { _tag: "Builtin", id: "pico/models" },
              {
                _tag: "Directory",
                dir: `${home}/user/plugins/config`,
                status: {
                  _tag: "Off",
                  reason: {
                    _tag: "SharedName",
                    name: "config",
                    plugins: [{ _tag: "Host", id: "pico/config" }],
                  },
                },
              },
              {
                _tag: "Directory",
                dir: `${home}/user/plugins/daemon`,
                status: {
                  _tag: "Off",
                  reason: {
                    _tag: "DuplicateId",
                    plugins: [{ _tag: "Builtin", id: "pico/daemon" }],
                  },
                },
              },
            ],
          },
        });
      }),
    60_000,
  );

  it.live(
    "is not reached when a plugin directory defines an action of a builtin: the daemon boots with that directory off, and the builtin answers its action",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["thief"]);
        const daemon = yield* spawned("shortIdle", ["--home", home]);
        yield* daemon.ready;
        const client = yield* connect(yield* daemonFileOf(home));
        const listed = yield* client.Call({ action: "plugins_list", input: {} });
        expect(listed).toMatchObject({
          _tag: "Success",
          output: {
            plugins: expect.arrayContaining([
              { _tag: "Builtin", id: "pico/daemon", status: { _tag: "On" } },
              {
                _tag: "Directory",
                dir: `${home}/user/plugins/thief`,
                id: "acme/thief",
                status: {
                  _tag: "Off",
                  reason: {
                    _tag: "DuplicateAction",
                    action: "daemon_status",
                    plugins: ["pico/daemon"],
                  },
                },
              },
            ]),
          },
        });
        expect(yield* client.Call({ action: "daemon_status", input: {} })).toMatchObject({
          _tag: "Success",
          output: { _tag: "Unsupervised" },
        });
      }),
    60_000,
  );

  it.live(
    "is 1 for every other failure: a plugin of the host off, a home that cannot be made, or arguments it does not take",
    () =>
      Effect.gen(function* () {
        const blocked = yield* homeWith();
        yield* Effect.promise(() => Bun.write(`${blocked}/data/config`, "not a directory\n"));
        const hostOff = yield* failedBoot(["--home", blocked]);
        expect(hostOff).toMatchObject({ code: 1, ready: false });
        expect(hostOff.stderr).toContain("pico-daemon: pico/config is part of the host");
        expect(yield* exists(`${blocked}/state/daemon.json`)).toBe(false);

        const file = `${yield* homeWith()}/home`;
        yield* Effect.promise(() => Bun.write(file, "a file, not a home\n"));
        const unmade = yield* failedBoot(["--home", file]);
        expect(unmade).toMatchObject({ code: 1, ready: false });
        expect(unmade.stderr).toContain(`pico-daemon: `);
        expect(unmade.stderr).toContain(file);

        const unasked = yield* homeWith();
        const odd = yield* failedBoot(["--home", unasked, "--port", "4000"]);
        expect(odd).toMatchObject({
          code: 1,
          ready: false,
          stderr: `pico-daemon: pico-daemon takes only --home <dir>, but it got --home ${unasked} --port 4000\n`,
        });
      }),
    60_000,
  );
});
