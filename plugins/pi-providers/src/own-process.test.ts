import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { fakeModel, reply, status } from "../test/fake-model.ts";
import { authFile, copilotKey } from "../test/models.ts";
import { recordingProxy } from "../test/recording-proxy.ts";
import { treeOf } from "../test/tree.ts";

const script = new URL("../test/own-process.ts", import.meta.url).pathname;
const slowLoad = new URL("../test/slow-load.ts", import.meta.url).pathname;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const Printed = Schema.Struct({
  replies: Schema.Array(Schema.Struct({ _tag: Schema.String })),
  before: Schema.Record(Schema.String, Schema.String),
  after: Schema.Record(Schema.String, Schema.String),
});

const SlowLoadPrinted = Schema.Struct({
  statuses: Schema.Array(Schema.Struct({ plugin: Schema.String, status: Schema.String })),
  loadingAtBoot: Schema.Boolean,
  loadStarted: Schema.Boolean,
  blocked: Schema.Boolean,
});

// The variables that steer where pi-utils puts omp's files; the child gets only its own.
const steering = [
  "PI_CONFIG_DIR",
  "PI_CODING_AGENT_DIR",
  "OMP_PROFILE",
  "PI_PROFILE",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
];

describe("pico/pi-providers in a process of its own", () => {
  it.live(
    "writes no file under HOME, its XDG directories or the working directory, contacts nothing but the model endpoint, and leaves its environment as it was, while it loads and sends",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const fake = yield* fakeModel;
        // pi-ai keeps a request a provider refused with 400 in a file of its own.
        fake.answer([
          reply([{ type: "text", text: "Hello." }]),
          reply([{ type: "text", text: "Hello." }]),
          status(400, {}, '{"error":{"type":"invalid_request_error","message":"bad field"}}'),
        ]);
        const proxy = yield* recordingProxy;
        const home = yield* fs.makeTempDirectoryScoped();
        const cwd = yield* fs.makeTempDirectoryScoped();
        const data = yield* fs.makeTempDirectoryScoped();
        const logins = yield* fs.makeTempDirectoryScoped();
        // pi-utils puts omp's files under $XDG_*_HOME/omp when that directory exists.
        for (const dir of [".omp/agent", ".local/share/omp", ".local/state/omp", ".cache/omp"])
          yield* fs.makeDirectory(`${home}/${dir}`, { recursive: true });
        // pi-natives deletes the older versions that no process holds and nothing touched for ten
        // minutes in its natives directory: PI_NATIVES_DIR, else omp's, here under XDG_DATA_HOME.
        const natives = `${home}/.local/share/omp/natives/1.0.0`;
        yield* fs.makeDirectory(natives, { recursive: true });
        yield* fs.writeFileString(`${natives}/pi_natives.node`, "old addon\n");
        const hourAgo = (yield* Clock.currentTimeMillis) / 1000 - 60 * 60;
        yield* fs.utimes(natives, hourAgo, hourAgo);
        yield* fs.writeFileString(`${home}/.env`, "PICO_HOME_DOTENV=from-home\n");
        yield* fs.writeFileString(`${home}/.omp/agent/.env`, "PICO_OMP_DOTENV=from-omp\n");
        const file = yield* authFile(logins, {
          "github-copilot": copilotKey,
          "openai-codex": "key-1",
        });
        const homeBefore = yield* treeOf(home);
        const proxied = `http://127.0.0.1:${proxy.port}`;
        const inherited = Object.fromEntries(
          Object.entries(Bun.env).filter(([name]) => !steering.includes(name)),
        );
        const child = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.spawn([process.execPath, script], {
              cwd,
              stdout: "pipe",
              stderr: "pipe",
              env: {
                ...inherited,
                HOME: home,
                XDG_DATA_HOME: `${home}/.local/share`,
                XDG_STATE_HOME: `${home}/.local/state`,
                XDG_CACHE_HOME: `${home}/.cache`,
                NODE_ENV: "production",
                // Bun itself caches transpiled files under $XDG_CACHE_HOME/bun.
                BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
                HTTP_PROXY: proxied,
                HTTPS_PROXY: proxied,
                ALL_PROXY: proxied,
                http_proxy: proxied,
                https_proxy: proxied,
                all_proxy: proxied,
                NO_PROXY: "127.0.0.1",
                no_proxy: "127.0.0.1",
                PICO_TEST_MODEL_URL: fake.url,
                PICO_TEST_AUTH_FILE: file,
                PICO_TEST_DATA_DIR: data,
              },
            }),
          ),
          (child) =>
            Effect.promise(() => {
              child.kill("SIGKILL");
              return child.exited;
            }),
        );
        const [out, err, code] = yield* Effect.promise(() =>
          Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
          ]),
        );
        expect({ code, err }).toMatchObject({ code: 0 });
        const printed = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(Printed))(
          out.trim().split("\n").at(-1),
        );
        expect(printed.replies.map(({ _tag }) => _tag)).toEqual(["Reply", "Reply", "Error"]);
        expect(fake.seen.map(({ path }) => path.split("/").at(-1))).toEqual([
          "messages",
          "responses",
          "messages",
        ]);
        expect(proxy.lines).toEqual([]);
        expect(printed.after).toEqual(printed.before);
        expect(printed.after.PICO_HOME_DOTENV).toBeUndefined();
        expect(printed.after.PICO_OMP_DOTENV).toBeUndefined();
        expect(yield* treeOf(home)).toEqual(homeBefore);
        expect(yield* treeOf(cwd)).toEqual([]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );

  const homeId = "0b5c2a8e-4f1d-4c3a-9e7b-2d6f8a1c3e5b";
  const homedirId = "7d1e4f2a-9c3b-4e5d-8a6f-1b2c3d4e5f60";
  for (const { title, sameHome, configDir, inHome, inHomedir, sent } of [
    {
      title:
        "sends an install id of its own, not the one omp left under HOME, when the homedir pico hands it has none, and writes nothing under HOME",
      sameHome: false,
      configDir: undefined,
      inHome: homeId,
      inHomedir: undefined,
      sent: undefined,
    },
    {
      title:
        "sends the install id omp left under the homedir pico hands it, not the one omp left under HOME",
      sameHome: false,
      configDir: undefined,
      inHome: homeId,
      inHomedir: homedirId,
      sent: homedirId,
    },
    {
      title:
        "sends the install id omp left under the homedir pico hands it, and writes none under HOME, when HOME has none",
      sameHome: false,
      configDir: undefined,
      inHome: undefined,
      inHomedir: homedirId,
      sent: homedirId,
    },
    {
      title:
        "sends an install id of its own, and leaves omp's file as it was, when the install-id omp left under the homedir holds two ids run together",
      sameHome: false,
      configDir: undefined,
      inHome: undefined,
      inHomedir: `${homedirId}${homedirId}`,
      sent: undefined,
    },
    {
      title:
        "sends the install id omp left in HOME itself when PI_CONFIG_DIR is / and HOME is the homedir, and writes none of its own",
      sameHome: true,
      configDir: "/",
      inHome: undefined,
      inHomedir: homeId,
      sent: homeId,
    },
  ])
    it.live(
      title,
      () =>
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          const fake = yield* fakeModel;
          // pi-ai keeps the request a provider refused with 400 under omp's directory.
          fake.answer([
            reply([{ type: "text", text: "Hello." }]),
            reply([{ type: "text", text: "Hello." }]),
            status(400, {}, '{"error":{"type":"invalid_request_error","message":"bad field"}}'),
          ]);
          const root = yield* fs.makeTempDirectoryScoped();
          const data = yield* fs.makeTempDirectoryScoped();
          const logins = yield* fs.makeTempDirectoryScoped();
          // own-process.ts hands pico/pi-providers `${data}/home` as its homedir. Unless HOME is that
          // directory, HOME ends in its whole path, so a PI_CONFIG_DIR relative to the homedir
          // instead of HOME lands under root.
          const homedir = `${data}/home`;
          const home = sameHome ? homedir : `${root}${homedir}`;
          for (const [dir, id] of [
            [home, inHome],
            [homedir, inHomedir],
          ] as const) {
            const omp = configDir === "/" ? dir : `${dir}/.omp`;
            yield* fs.makeDirectory(omp, { recursive: true });
            if (id) yield* fs.writeFileString(`${omp}/install-id`, `${id}\n`);
          }
          const file = yield* authFile(logins, {
            "github-copilot": copilotKey,
            "openai-codex": "key-1",
          });
          const rootBefore = yield* treeOf(root);
          const homedirBefore = yield* treeOf(homedir);
          const child = yield* Effect.acquireRelease(
            Effect.sync(() =>
              Bun.spawn([process.execPath, script], {
                cwd: data,
                stdout: "pipe",
                stderr: "pipe",
                env: {
                  ...Object.fromEntries(
                    Object.entries(Bun.env).filter(([name]) => !steering.includes(name)),
                  ),
                  HOME: home,
                  ...(configDir === undefined ? {} : { PI_CONFIG_DIR: configDir }),
                  BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
                  PICO_TEST_MODEL_URL: fake.url,
                  PICO_TEST_AUTH_FILE: file,
                  PICO_TEST_DATA_DIR: data,
                },
              }),
            ),
            (child) =>
              Effect.promise(() => {
                child.kill("SIGKILL");
                return child.exited;
              }),
          );
          const [err, code] = yield* Effect.promise(() =>
            Promise.all([
              new Response(child.stderr).text(),
              child.exited,
              new Response(child.stdout).text(),
            ]),
          );
          expect({ code, err }).toMatchObject({ code: 0 });
          const codex = fake.seen.find(({ path }) => path.endsWith("/codex/responses"));
          expect(codex?.body).toMatchObject({
            client_metadata: { "x-codex-installation-id": sent ?? expect.stringMatching(uuid) },
          });
          const others = [homeId, homedirId].filter((id) => id !== sent);
          expect(
            fake.seen.filter(({ headers, body }) =>
              others.some((id) => JSON.stringify([...headers, body]).includes(id)),
            ),
          ).toEqual([]);
          expect(yield* treeOf(root)).toEqual(rootBefore);
          expect(yield* treeOf(homedir)).toEqual(homedirBefore);
        }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
      60_000,
    );

  it.live(
    "loads pi-ai after the boot, so a load that holds the thread past a setup's deadline leaves the plugin set up next on, and starts it without any call",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped();
        const data = yield* fs.makeTempDirectoryScoped();
        const child = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.spawn([process.execPath, slowLoad], {
              cwd: home,
              stdout: "pipe",
              stderr: "pipe",
              env: {
                ...Object.fromEntries(
                  Object.entries(Bun.env).filter(([name]) => !steering.includes(name)),
                ),
                HOME: home,
                BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
                PICO_TEST_DATA_DIR: data,
              },
            }),
          ),
          (child) =>
            Effect.promise(() => {
              child.kill("SIGKILL");
              return child.exited;
            }),
        );
        const [out, err, code] = yield* Effect.promise(() =>
          Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
          ]),
        );
        expect({ code, err }).toMatchObject({ code: 0 });
        expect(
          yield* Schema.decodeUnknownEffect(Schema.fromJsonString(SlowLoadPrinted))(
            out.trim().split("\n").at(-1),
          ),
        ).toEqual({
          statuses: [
            { plugin: "pico/transcript", status: "On" },
            { plugin: "pico/images", status: "On" },
            { plugin: "pico/models", status: "On" },
            { plugin: "pico/settings", status: "On" },
            { plugin: "pico/pi-providers", status: "On" },
            { plugin: "test/later", status: "On" },
          ],
          loadingAtBoot: false,
          loadStarted: true,
          blocked: true,
        });
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
    60_000,
  );
});
