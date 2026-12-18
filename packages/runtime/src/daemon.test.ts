import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { connect, readEndpoint } from "@usepico/server/client";
import { type Component, DeviceTree, type Host } from "@usepico/ui-api";
import {
  clientOf,
  created,
  createdOutcome,
  entries,
  endpointOf,
  exists,
  fileText,
  finished,
  modeOf,
  notRunning,
  removed,
  serverDir,
  serverFile,
  spawned,
  tempDir,
  writeFile,
} from "../test/runtime-process.ts";
import { withFirstParty } from "../test/first-party.ts";

// The daemon on a home with this checkout's plugins installed, unless the home has plugins already.
const started = (root: string, home: string) =>
  Effect.gen(function* () {
    if (!(yield* exists(`${home}/plugins`))) yield* withFirstParty(home);
    const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
    yield* daemon.ready;
    return daemon;
  });

const failed = (root: string, args: ReadonlyArray<string>) => finished({ args, root });

const listed = { _tag: "Success", output: [] };

const startedWithout = (disabled: string) =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    const home = `${root}/home`;
    yield* writeFile(`${home}/user/pico.toml`, `[plugins."${disabled}"]\nenabled = false\n`);
    const daemon = yield* started(root, home);
    const client = yield* clientOf(home);
    return { report: daemon.stdout(), roots: client.roots };
  });

// The first row of pico/layout/root's Snapshot, down to the props of the Device node in its Theme node.
const rootRows = Schema.Struct({
  rows: Schema.Tuple([
    Schema.Struct({
      node: Schema.Struct({
        c: Schema.Tuple([
          Schema.Struct({
            p: Schema.Struct({
              module: Schema.Struct({ sha256: Schema.String, fetch: Schema.Json }),
              export: Schema.String,
              props: Schema.Json,
            }),
          }),
        ]),
      }),
    }),
  ]),
});

describe("pico-runtime daemon", () => {
  it.live(
    "boots an empty home with pico/daemon alone: prints its report and the ready line, writes no daemon.json and no plugins.json, and a client finds no pico/server",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
        yield* daemon.ready;
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(/^@usepico\/daemon +pico\/daemon +on$/u),
          "pico-daemon ready",
          "",
        ]);
        expect(yield* exists(`${home}/state/daemon.json`)).toBe(false);
        expect(yield* exists(`${home}/state/plugins.json`)).toBe(false);
        expect((yield* notRunning(home)).reason).toStrictEqual({
          _tag: "NoServerFile",
          file: serverFile(home),
        });
      }),
    60_000,
  );

  it.live(
    "boots a home with this checkout's plugins installed: reports each on, a client finds pico/server through the home's data dir, and creating a session loads pi-natives from pico/models' own version directory, writing no addon into the home and nothing under ~/.omp",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(/^@usepico\/aside +pico\/aside +on$/u),
          expect.stringMatching(/^@usepico\/base +pico\/base +on$/u),
          expect.stringMatching(/^@usepico\/compaction +pico\/compaction +on$/u),
          expect.stringMatching(/^@usepico\/daemon +pico\/daemon +on$/u),
          expect.stringMatching(/^@usepico\/files +pico\/files +on$/u),
          expect.stringMatching(/^@usepico\/history +pico\/history +on$/u),
          expect.stringMatching(/^@usepico\/instructions +pico\/instructions +on$/u),
          expect.stringMatching(/^@usepico\/jobs +pico\/jobs +on$/u),
          expect.stringMatching(/^@usepico\/layout +pico\/layout +on$/u),
          expect.stringMatching(/^@usepico\/loop +pico\/loop +on$/u),
          expect.stringMatching(/^@usepico\/models +pico\/models +on$/u),
          expect.stringMatching(/^@usepico\/profiles +pico\/profiles +on$/u),
          expect.stringMatching(/^@usepico\/prune +pico\/prune +on$/u),
          expect.stringMatching(/^@usepico\/repl +pico\/repl +on$/u),
          expect.stringMatching(/^@usepico\/rewind +pico\/rewind +on$/u),
          expect.stringMatching(/^@usepico\/server +pico\/server +on$/u),
          expect.stringMatching(/^@usepico\/sessions +pico\/sessions +on$/u),
          expect.stringMatching(/^@usepico\/shell +pico\/shell +on$/u),
          expect.stringMatching(/^@usepico\/skills +pico\/skills +on$/u),
          expect.stringMatching(/^@usepico\/tools +pico\/tools +on$/u),
          expect.stringMatching(/^@usepico\/transcript +pico\/transcript +on$/u),
          expect.stringMatching(/^@usepico\/ui +pico\/ui +on$/u),
          expect.stringMatching(/^@usepico\/workspaces +pico\/workspaces +on$/u),
          "pico-daemon ready",
          "",
        ]);
        expect(daemon.stderr()).toContain("pico/transcript set up in");
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
        expect(yield* exists(`${home}/state/daemon.json`)).toBe(false);
        expect(yield* created(home, "01KDVDNA006WS0A7AS7VS1T4TR", root)).toStrictEqual(
          createdOutcome,
        );
        expect(yield* exists(`${root}/.omp`)).toBe(false);
        expect(yield* exists(`${home}/cache`)).toBe(false);
        expect(
          (yield* entries(`${home}/data`, { recursive: true })).filter((path) =>
            path.endsWith(".node"),
          ),
        ).toEqual([]);
      }),
    60_000,
  );

  it.live(
    "boots a home with this checkout's plugins installed: a client's one root is pico/layout/root, whose Device node fetches pico/layout's device code by its sha256, which evaluates without require to a Tabs component that renders a device tree, and fetching another sha256 fails",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* started(root, home);
        const client = yield* clientOf(home);
        expect(client.roots).toStrictEqual([{ action: "pico/layout/root", input: {} }]);
        const ops = yield* client.subscribe("pico/layout/root", {});
        const [snapshot] = yield* Stream.runCollect(Stream.take(ops, 1));
        const [{ node }] = (yield* Schema.decodeUnknownEffect(rootRows)(snapshot)).rows;
        const [{ p }] = node.c;
        const { sha256 } = p.module;
        expect(snapshot).toMatchObject({
          _tag: "Snapshot",
          rows: [{ key: "root", node: { t: "Theme" } }],
        });
        expect(p).toStrictEqual({
          module: { sha256, fetch: { action: "pico/layout/device", input: { sha256 } } },
          export: "Tabs",
          props: { views: [] },
        });
        const fetched = yield* client.call("pico/layout/device", { sha256 });
        expect(fetched._tag).toBe("Success");
        const source = yield* Schema.decodeUnknownEffect(Schema.String)(
          fetched._tag === "Success" ? fetched.output : undefined,
        );
        expect(new Bun.CryptoHasher("sha256").update(source).digest("hex")).toBe(sha256);
        const module = { exports: {} };
        // oxlint-disable-next-line typescript/no-implied-eval -- a client shell evaluates device code this way
        new Function("module", "exports", source)(module, module.exports);
        expect(module.exports).toStrictEqual({ Tabs: expect.any(Function) });
        const renders: Array<unknown> = [];
        const host: Host = {
          render: (tree) => renders.push(tree),
          call: () => undefined,
          saved: undefined,
          save: () => undefined,
        };
        const { Tabs } = module.exports as { readonly Tabs: Component };
        Tabs(p.props, host);
        expect(renders).toHaveLength(1);
        yield* Schema.decodeUnknownEffect(DeviceTree)(renders[0]);
        expect(yield* client.call("pico/layout/device", { sha256: "0".repeat(64) })).toMatchObject({
          _tag: "Failure",
          code: "failed",
          message: expect.stringContaining("0".repeat(64)),
        });
        expect(yield* client.call("pico/layout/device", { sha256 })).toStrictEqual(fetched);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "hands its plugins the HOME it started with as the homedir, so pico/files reads ~/ under HOME, and creates no user dir in the home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(`${root}/notes.txt`, "under HOME\n");
        yield* started(root, home);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/files/read", { path: "~/notes.txt" })).toMatchObject({
          _tag: "Success",
          output: { path: `${root}/notes.txt` },
        });
        expect(yield* exists(`${home}/user`)).toBe(false);
      }),
    60_000,
  );

  it.live(
    "exits 75 on a home another daemon holds, naming the home, and leaves that daemon serving",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* started(root, home);
        yield* endpointOf(home);
        const before = yield* fileText(serverFile(home));

        const second = yield* failed(root, ["--home", home, "daemon"]);
        expect(second).toEqual({
          code: 75,
          stdout: "",
          stderr: `pico-daemon: another daemon holds ${home}\n`,
        });
        expect(yield* fileText(serverFile(home))).toBe(before);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live.each(["SIGTERM", "SIGINT"] as const)(
    "shuts down on %s: exits 0, removes server.json, stops listening and frees the home for the next daemon",
    (signal) =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const first = yield* started(root, home);
        const endpoint = yield* endpointOf(home);
        yield* first.signal(signal);
        expect(yield* first.exited).toBe(0);
        expect(first.stderr()).not.toContain("pico-daemon:");
        expect((yield* notRunning(home)).reason).toStrictEqual({
          _tag: "NoServerFile",
          file: serverFile(home),
        });
        expect(
          (yield* Effect.flip(
            connect(endpoint).pipe(Effect.catchTag("ProtocolMismatch", Effect.die)),
          )).reason,
        ).toStrictEqual({
          _tag: "NothingListens",
          port: endpoint.port,
        });

        yield* started(root, home);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live(
    "takes the home of a daemon killed with SIGKILL, whose server.json a client finds stale, and replaces that server.json",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const killed = yield* started(root, home);
        const stale = yield* endpointOf(home);
        yield* killed.signal("SIGKILL");
        yield* killed.exited;
        expect((yield* notRunning(home)).reason).toStrictEqual({
          _tag: "NothingListens",
          port: stale.port,
        });

        yield* started(root, home);
        expect(yield* endpointOf(home)).toStrictEqual(stale);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live(
    "exits 78 naming pico.toml when it does not parse, before it writes server.json",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(`${home}/user/pico.toml`, "[plugins\n");
        const daemon = yield* failed(root, ["--home", home, "daemon"]);
        expect(daemon).toEqual({
          code: 78,
          stdout: "",
          stderr: expect.stringMatching(
            new RegExp(
              `^pico-daemon: ${RegExp.escape(`${home}/user/pico.toml`)}: [^\\n]+\\n$`,
              "u",
            ),
          ),
        });
        expect(yield* exists(serverFile(home))).toBe(false);
      }),
    60_000,
  );

  it.live(
    "exits 78 naming HOME when HOME is not set, rather than taking the homedir from the user database",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* finished({
          args: ["--home", home, "daemon"],
          root,
          runtime: [
            "/usr/bin/env",
            "-u",
            "HOME",
            process.execPath,
            `${import.meta.dirname}/main.ts`,
          ],
        });
        expect(daemon).toEqual({ code: 78, stdout: "", stderr: "pico-daemon: HOME is not set\n" });
        expect(yield* exists(serverFile(home))).toBe(false);
      }),
    60_000,
  );

  it.live(
    "exits 1 with one stderr line when the daemon module fails to load",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const daemon = yield* finished({
          args: ["--home", home, "daemon"],
          root,
          runtime: [
            process.execPath,
            "--preload",
            `${import.meta.dirname}/../test/daemon-fails-to-load.ts`,
            `${import.meta.dirname}/main.ts`,
          ],
        });
        expect(daemon).toEqual({
          code: 1,
          stdout: "",
          stderr: "pico-daemon: the daemon module failed to load\n",
        });
      }),
    60_000,
  );

  it.live(
    "keeps a reason that spans lines on its one stderr line",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(`${home}/user/pico.toml`, '[plugins]\n"line\\nbreak" = 1\n');
        const daemon = yield* failed(root, ["--home", home, "daemon"]);
        expect(daemon).toEqual({
          code: 78,
          stdout: "",
          stderr: expect.stringMatching(/^pico-daemon: [^\n]*"line\\nbreak"[^\n]*\n$/u),
        });
      }),
    60_000,
  );

  it.live(
    "runs with a plugin its settings turn off, and the report says why",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(
          `${home}/user/pico.toml`,
          [
            '[plugins."@usepico/models"]',
            "authFile = 3",
            '[plugins."@usepico/profiles".profiles."team/worker"]',
            'deny = ["pico/shell/*"]',
            "",
          ].join("\n"),
        );
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(
            /^@usepico\/aside +pico\/aside +off +it requires pico\/loop and pico\/models, which are not on$/u,
          ),
          expect.stringMatching(/^@usepico\/base +pico\/base +on$/u),
          expect.stringMatching(
            /^@usepico\/compaction +pico\/compaction +off +it requires pico\/loop and pico\/models, which are not on$/u,
          ),
          expect.stringMatching(/^@usepico\/daemon +pico\/daemon +on$/u),
          expect.stringMatching(/^@usepico\/files +pico\/files +on$/u),
          expect.stringMatching(/^@usepico\/history +pico\/history +on$/u),
          expect.stringMatching(/^@usepico\/instructions +pico\/instructions +on$/u),
          expect.stringMatching(
            /^@usepico\/jobs +pico\/jobs +off +it requires pico\/loop, which is not on$/u,
          ),
          expect.stringMatching(/^@usepico\/layout +pico\/layout +on$/u),
          expect.stringMatching(
            /^@usepico\/loop +pico\/loop +off +it requires pico\/models, which is not on$/u,
          ),
          expect.stringMatching(
            /^@usepico\/models +pico\/models +off +bad settings: authFile: Expected string/u,
          ),
          expect.stringMatching(
            /^@usepico\/profiles +pico\/profiles +off +bad settings: profiles\.team\/worker: Expected a profile name that is not empty and has no \/$/u,
          ),
          expect.stringMatching(/^@usepico\/prune +pico\/prune +on$/u),
          expect.stringMatching(
            /^@usepico\/repl +pico\/repl +off +it requires pico\/loop, which is not on$/u,
          ),
          expect.stringMatching(/^@usepico\/rewind +pico\/rewind +on$/u),
          expect.stringMatching(/^@usepico\/server +pico\/server +on$/u),
          expect.stringMatching(
            /^@usepico\/sessions +pico\/sessions +off +it requires pico\/loop and pico\/jobs, which are not on$/u,
          ),
          expect.stringMatching(
            /^@usepico\/shell +pico\/shell +off +it requires pico\/jobs, which is not on$/u,
          ),
          expect.stringMatching(/^@usepico\/skills +pico\/skills +on$/u),
          expect.stringMatching(/^@usepico\/tools +pico\/tools +on$/u),
          expect.stringMatching(/^@usepico\/transcript +pico\/transcript +on$/u),
          expect.stringMatching(/^@usepico\/ui +pico\/ui +on$/u),
          expect.stringMatching(/^@usepico\/workspaces +pico\/workspaces +on$/u),
          "pico-daemon ready",
          "",
        ]);
        const client = yield* clientOf(home);
        expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
      }),
    60_000,
  );

  it.live(
    "runs with pico/server disabled in pico.toml, says so in the report, and a client finds it not running",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@usepico/server"]\nenabled = false\n',
        );
        const daemon = yield* started(root, home);
        expect(daemon.stdout().split("\n")).toEqual([
          expect.stringMatching(/^@usepico\/aside +pico\/aside +on$/u),
          expect.stringMatching(/^@usepico\/base +pico\/base +on$/u),
          expect.stringMatching(/^@usepico\/compaction +pico\/compaction +on$/u),
          expect.stringMatching(/^@usepico\/daemon +pico\/daemon +on$/u),
          expect.stringMatching(/^@usepico\/files +pico\/files +on$/u),
          expect.stringMatching(/^@usepico\/history +pico\/history +on$/u),
          expect.stringMatching(/^@usepico\/instructions +pico\/instructions +on$/u),
          expect.stringMatching(/^@usepico\/jobs +pico\/jobs +on$/u),
          expect.stringMatching(
            /^@usepico\/layout +pico\/layout +off  it requires pico\/server, which is not on$/u,
          ),
          expect.stringMatching(/^@usepico\/loop +pico\/loop +on$/u),
          expect.stringMatching(/^@usepico\/models +pico\/models +on$/u),
          expect.stringMatching(/^@usepico\/profiles +pico\/profiles +on$/u),
          expect.stringMatching(/^@usepico\/prune +pico\/prune +on$/u),
          expect.stringMatching(/^@usepico\/repl +pico\/repl +on$/u),
          expect.stringMatching(/^@usepico\/rewind +pico\/rewind +on$/u),
          expect.stringMatching(/^@usepico\/server +- +off +disabled in pico\.toml$/u),
          expect.stringMatching(/^@usepico\/sessions +pico\/sessions +on$/u),
          expect.stringMatching(/^@usepico\/shell +pico\/shell +on$/u),
          expect.stringMatching(/^@usepico\/skills +pico\/skills +on$/u),
          expect.stringMatching(/^@usepico\/tools +pico\/tools +on$/u),
          expect.stringMatching(/^@usepico\/transcript +pico\/transcript +on$/u),
          expect.stringMatching(/^@usepico\/ui +pico\/ui +on$/u),
          expect.stringMatching(/^@usepico\/workspaces +pico\/workspaces +on$/u),
          "pico-daemon ready",
          "",
        ]);
        expect(yield* exists(serverDir(home))).toBe(false);
        expect((yield* notRunning(home)).reason).toStrictEqual({
          _tag: "NoServerFile",
          file: serverFile(home),
        });
      }),
    60_000,
  );

  it.live(
    "runs with pico/layout disabled in pico.toml, says so in the report, and a client's Initialize answers no roots",
    () =>
      Effect.gen(function* () {
        const { report, roots } = yield* startedWithout("@usepico/layout");
        expect(report).toMatch(/^@usepico\/layout +- +off +disabled in pico\.toml$/mu);
        expect(roots).toStrictEqual([]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "runs with pico/ui disabled in pico.toml, reports pico/layout off because it requires pico/ui, and a client's Initialize answers no roots",
    () =>
      Effect.gen(function* () {
        const { report, roots } = yield* startedWithout("@usepico/ui");
        expect(report).toMatch(
          /^@usepico\/layout +pico\/layout +off +it requires pico\/ui, which is not on$/mu,
        );
        expect(roots).toStrictEqual([]);
      }).pipe(Effect.scoped),
    60_000,
  );

  it.live(
    "leaves the server.json of a daemon killed with SIGKILL when the next one runs with pico/server disabled, and a client reading it finds pico/server not running",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const killed = yield* started(root, home);
        const stale = yield* endpointOf(home);
        yield* killed.signal("SIGKILL");
        yield* killed.exited;
        yield* writeFile(
          `${home}/user/pico.toml`,
          '[plugins."@usepico/server"]\nenabled = false\n',
        );
        const daemon = yield* started(root, home);
        expect(daemon.stdout()).toMatch(/^@usepico\/server +- +off +disabled in pico\.toml$/mu);
        expect(yield* readEndpoint(serverDir(home))).toStrictEqual(stale);
        // Another process may have taken the port since the kill.
        expect(["NothingListens", "TokenRefused"]).toContain((yield* notRunning(home)).reason._tag);
      }),
    60_000,
  );

  it.live(
    "keeps server.json and daemon.lock its owner's to read and write under a umask that strips the owner's bits, so the next daemon takes the home",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const home = `${root}/home`;
        const lock = `${home}/state/daemon.lock`;
        const first = yield* started(root, home);
        yield* first.signal("SIGTERM");
        expect(yield* first.exited).toBe(0);
        yield* removed(lock);
        for (const _ of [1, 2]) {
          const daemon = yield* spawned({ args: ["--home", home, "daemon"], root, umask: "777" });
          yield* daemon.ready;
          yield* endpointOf(home);
          expect(yield* modeOf(serverFile(home))).toBe(0o600);
          expect(yield* modeOf(lock)).toBe(0o600);
          yield* daemon.signal("SIGTERM");
          expect(yield* daemon.exited).toBe(0);
          expect(yield* exists(serverFile(home))).toBe(false);
        }
      }),
    60_000,
  );

  it.live(
    "exits 1 with the reason when the home cannot be made",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        yield* writeFile(`${root}/home`, "a file, not a home\n");
        const daemon = yield* failed(root, ["--home", `${root}/home`, "daemon"]);
        expect(daemon).toEqual({
          code: 1,
          stdout: "",
          stderr: expect.stringMatching(/^pico-daemon: [^\n]*\/home[^\n]*\n$/u),
        });
      }),
    60_000,
  );

  it.live(
    "runs on --home given before or after the subcommand, resolves a relative one against its working directory, and never takes the home from PICO_HOME",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const env = { PICO_HOME: `${root}/env-home` };
        const homes = [
          [["--home", "before", "daemon"], "before"],
          [["daemon", "--home", "after"], "after"],
        ] as const;
        for (const [args, relative] of homes) {
          const home = `${root}/${relative}`;
          yield* withFirstParty(home);
          const daemon = yield* spawned({ args, root, env });
          yield* daemon.ready;
          const client = yield* clientOf(home);
          expect(yield* client.call("pico/transcript/list", {})).toStrictEqual(listed);
          expect(yield* failed(root, ["--home", relative, "daemon"])).toEqual({
            code: 75,
            stdout: "",
            stderr: `pico-daemon: another daemon holds ${home}\n`,
          });
        }
        expect(yield* exists(`${root}/env-home`)).toBe(false);
      }),
    60_000,
  );
});
