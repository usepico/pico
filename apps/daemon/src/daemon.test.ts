import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { connect, NotRunning } from "@pico/protocol";
import {
  daemonFileOf,
  exists,
  homeWith,
  kindOf,
  linkAt,
  markerIn,
  modeOf,
  spawned,
  statusOf,
  until,
} from "../test/daemon-process.ts";
import { sentAlone } from "../test/raw-connection.ts";

const outputOf = (outcome: unknown) =>
  Schema.decodeUnknownSync(
    Schema.Struct({ _tag: Schema.Literal("Success"), output: Schema.Unknown }),
  )(outcome).output;

const Listed = Schema.Struct({
  plugins: Schema.Array(
    Schema.Struct({
      _tag: Schema.String,
      dir: Schema.optionalKey(Schema.String),
      id: Schema.optionalKey(Schema.String),
      status: Schema.Unknown,
    }),
  ),
  restartPending: Schema.Boolean,
});

const listed = Schema.decodeUnknownSync(Listed);

describe("pico-daemon", () => {
  it.live(
    "boots a home, prints a line as each boot step starts and one ready line once daemon.json holds its port and token, and serves PicoRpcs only to a client that presents the token",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["probe", "lonely", "inner", "own-effect", "own-api"]);
        yield* Effect.promise(() => Bun.write(`${home}/elsewhere`, "untouched\n"));
        yield* linkAt(`${home}/elsewhere`, `${home}/state/daemon.json`);
        const daemon = yield* spawned("main", ["--home", home]);
        const port = yield* daemon.ready;
        expect(yield* kindOf(`${home}/state/daemon.json`)).toBe("File");
        expect(yield* Effect.promise(() => Bun.file(`${home}/elsewhere`).text())).toBe(
          "untouched\n",
        );
        expect(daemon.stdout().split("\n")).toStrictEqual([
          ...["inner", "lonely", "own-api", "own-effect", "probe"].map(
            (name) => `pico-daemon booting importing plugin directory ${home}/user/plugins/${name}`,
          ),
          "pico-daemon booting checking plugin settings",
          "pico-daemon booting opening pico.db",
          "pico-daemon booting setting up pico/config",
          "pico-daemon booting setting up pico/daemon",
          "pico-daemon booting setting up pico/plugins",
          "pico-daemon booting setting up test/probe",
          "pico-daemon booting recovering interrupted runs",
          "pico-daemon booting starting background work",
          `pico-daemon ready ws://127.0.0.1:${port}/rpc`,
          "",
        ]);
        const file = yield* daemonFileOf(home);
        expect(file).toStrictEqual({
          pid: daemon.pid,
          port,
          token: file.token,
          protocolVersion: 2,
        });
        expect(file.token).toMatch(/^[\w-]{43,}$/u);
        expect(yield* modeOf(`${home}/state/daemon.json`)).toBe(0o600);
        expect(daemon.stderr()).toContain(`listening on 127.0.0.1:${port}`);

        const rpc = `http://127.0.0.1:${port}/rpc`;
        expect(yield* statusOf(rpc)).toBe(401);
        expect(yield* statusOf(`${rpc}?token=${file.token.slice(1)}x`)).toBe(401);
        expect(yield* statusOf(`http://127.0.0.1:${port}/other?token=${file.token}`)).toBe(404);
        const refused = yield* Effect.flip(
          Effect.scoped(Effect.asVoid(connect({ port, token: `${file.token.slice(1)}x` }))),
        );
        expect(refused).toBeInstanceOf(NotRunning);
        expect(daemon.stderr()).not.toContain(file.token);

        const client = yield* connect(file);
        const { plugins } = listed(
          outputOf(yield* client.Call({ action: "plugins_list", input: {} })),
        );
        expect(plugins.filter(({ _tag }) => _tag === "Directory")).toMatchObject([
          {
            dir: `${home}/user/plugins/inner`,
            status: {
              _tag: "Off",
              reason: { _tag: "Broken", message: expect.stringContaining("effect") },
            },
          },
          {
            dir: `${home}/user/plugins/lonely`,
            status: {
              _tag: "Off",
              reason: { _tag: "Broken", message: expect.stringContaining("left-pad") },
            },
          },
          {
            dir: `${home}/user/plugins/own-api`,
            status: {
              _tag: "Off",
              reason: {
                _tag: "Broken",
                message: expect.stringMatching(
                  /the daemon does not load another copy of @pico\/plugin-api: \S+\/own-api\/node_modules\/@pico\/plugin-api\/own\.js; plugins share the daemon's copy/u,
                ),
              },
            },
          },
          {
            dir: `${home}/user/plugins/own-effect`,
            status: {
              _tag: "Off",
              reason: {
                _tag: "Broken",
                message: expect.stringMatching(
                  /the daemon does not load another copy of effect: \S+\/own-effect\/node_modules\/effect\/own\.js; plugins share the daemon's copy/u,
                ),
              },
            },
          },
          { dir: `${home}/user/plugins/probe`, id: "test/probe", status: { _tag: "On" } },
        ]);
        expect(yield* exists(`${home}/user/plugins/lonely/node_modules`)).toBe(false);
        expect(daemon.stderr()).not.toContain("the plugin's own");
        expect(outputOf(yield* client.Call({ action: "probe_hello", input: {} }))).toStrictEqual({
          sameEffect: true,
          hashRing: true,
        });

        const ticks = yield* Stream.runCollect(
          Stream.take(client.Subscribe({ action: "probe_ticks", input: { label: "taken" } }), 3),
        );
        expect(ticks).toStrictEqual([0, 1, 2]);
        yield* until(exists(markerIn(home, "ticks-stopped-taken")), "the ticks finalizer");

        yield* daemon.signal("SIGTERM");
        expect(yield* daemon.exited).toBe(0);
        expect(yield* exists(`${home}/state/daemon.json`)).toBe(false);
      }),
    60_000,
  );

  it.live(
    "answers a request of up to 16 MiB, 16,777,216 bytes, and closes the connection with 1009 on one byte more, or at the limit it is started with",
    () =>
      Effect.gen(function* () {
        const limits = [
          ["main", 16_777_216],
          ["smallRequests", 4096],
        ] as const;
        for (const [entry, limit] of limits) {
          const home = yield* homeWith();
          const daemon = yield* spawned(entry, ["--home", home]);
          const port = yield* daemon.ready;
          const { token } = yield* daemonFileOf(home);
          expect({ entry, at: yield* sentAlone(port, token, limit) }).toStrictEqual({
            entry,
            at: "answered",
          });
          expect({ entry, over: yield* sentAlone(port, token, limit + 1) }).toStrictEqual({
            entry,
            over: "closed with 1009",
          });
        }
      }),
    60_000,
  );

  it.live(
    "pushes the plugins_list output through plugins_watch, then the new output after plugins_disable, and leaves a daemon.json it did not write",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["probe"]);
        const daemon = yield* spawned("shortIdle", ["--home", home]);
        yield* daemon.ready;
        const client = yield* connect(yield* daemonFileOf(home));
        const watched = yield* Stream.toPull(
          client.Subscribe({ action: "plugins_watch", input: {} }),
        );
        const [first] = yield* watched;
        expect(first).toStrictEqual(
          outputOf(yield* client.Call({ action: "plugins_list", input: {} })),
        );
        expect(listed(first).restartPending).toBe(false);
        expect(
          outputOf(
            yield* client.Call({ action: "plugins_disable", input: { plugin: "test/probe" } }),
          ),
        ).toMatchObject({ _tag: "Written" });
        const [next] = yield* watched;
        expect(listed(next).restartPending).toBe(true);

        const newer =
          '{"pid":1,"port":1,"token":"a-newer-daemon-a-newer-daemon-a-newer-daemo","protocolVersion":2}';
        yield* Effect.promise(() => Bun.write(`${home}/state/daemon.json`, newer));
        yield* daemon.signal("SIGTERM");
        expect(yield* daemon.exited).toBe(0);
        expect(yield* Effect.promise(() => Bun.file(`${home}/state/daemon.json`).text())).toBe(
          newer,
        );
      }),
    60_000,
  );

  it.live(
    "refuses to start on a home another daemon holds, even after that daemon collected its garbage, while a daemon on another home listens on a port and with a token of its own",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["probe"]);
        const first = yield* spawned("shortIdle", ["--home", home]);
        const port = yield* first.ready;
        const file = yield* daemonFileOf(home);
        const client = yield* connect(file);
        outputOf(yield* client.Call({ action: "probe_gc", input: {} }));
        const second = yield* spawned("shortIdle", ["--home", home]);
        yield* until(
          Effect.map(second.running, (running) => !running || second.stdout() !== ""),
          "the second daemon to exit or get ready",
        );
        expect(second.stdout()).toBe("");
        expect(yield* second.exited).toBe(1);
        expect(second.stderr()).toContain(
          `another daemon holds ${home}; the last daemon.json there names pid ${first.pid}`,
        );
        expect(yield* daemonFileOf(home)).toStrictEqual(file);
        const otherHome = yield* homeWith();
        const other = yield* spawned("shortIdle", ["--home", otherHome]);
        expect(yield* other.ready).not.toBe(port);
        expect((yield* daemonFileOf(otherHome)).token).not.toBe(file.token);
        expect(yield* first.running).toBe(true);
      }),
    60_000,
  );

  it.live(
    "opens no listener until every plugin's setup has returned",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["sleepy"]);
        const daemon = yield* spawned("shortIdle", ["--home", home]);
        yield* until(exists(`${home}/data/sleepy/setup-waiting`), "the sleepy setup");
        yield* Effect.sleep("300 millis");
        expect(daemon.stdout()).toMatch(/\npico-daemon booting setting up test\/sleepy\n$/u);
        expect(daemon.stderr()).not.toContain("listening on");
        expect(yield* exists(`${home}/state/daemon.json`)).toBe(false);
        yield* Effect.promise(() => Bun.write(`${home}/data/sleepy/release`, ""));
        yield* daemon.ready;
        const log = daemon.stderr();
        expect(log.indexOf("test/sleepy set up")).toBeGreaterThan(-1);
        expect(log.indexOf("listening on")).toBeGreaterThan(log.indexOf("test/sleepy set up"));
      }),
    60_000,
  );

  it.live(
    "keeps each boot step on one line, with the control characters, quotes and backslashes of a directory's name escaped",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        const name = 'odd "one"\\\t\x01\x7f\x85\npico-daemon ready ws:fake';
        yield* Effect.promise(() => Bun.write(`${home}/user/plugins/${name}/package.json`, "{}"));
        const daemon = yield* spawned("shortIdle", ["--home", home]);
        const port = yield* daemon.ready;
        const lines = daemon.stdout().split("\n");
        expect(lines[0]).toBe(
          `pico-daemon booting importing plugin directory ${home}/user/plugins/odd \\"one\\"\\\\\\t\\001\\177\\302\\205\\npico-daemon ready ws:fake`,
        );
        expect(lines.filter((line) => line.startsWith("pico-daemon ready"))).toStrictEqual([
          `pico-daemon ready ws://127.0.0.1:${port}/rpc`,
        ]);
      }),
    60_000,
  );
});
