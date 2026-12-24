import * as BunServices from "@effect/platform-bun/BunServices";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";

const ready = /Ready on http:\/\/(127\.0\.0\.1:\d+)/u;

// `bun --bun` puts a directory first in PATH whose `node` is Bun, and under Bun wrangler's dev proxy
// answers every websocket with 503.
const nodePath = (process.env["PATH"] ?? "")
  .split(":")
  .filter((dir) => !dir.includes("/bun-node-"))
  .join(":");

// Runs the worker in workerd under `wrangler dev`, with a home of its own, so it finds no Cloudflare
// login and no token, sends no metrics and looks for no update.
export const serveInWrangler = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const home = yield* fs.makeTempDirectoryScoped({ prefix: "relay-wrangler-" });
  const package_ = path.dirname(import.meta.dirname);
  const wrangler = yield* spawner.spawn(
    ChildProcess.make(
      path.join(package_, "node_modules/.bin/wrangler"),
      [
        "dev",
        `--config=${path.join(package_, "wrangler.toml")}`,
        `--persist-to=${path.join(home, "state")}`,
        "--local",
        "--ip=127.0.0.1",
        "--port=0",
        "--inspector-port=0",
        "--show-interactive-dev-session=false",
      ],
      {
        cwd: home,
        env: {
          PATH: nodePath,
          HOME: home,
          XDG_CONFIG_HOME: home,
          TMPDIR: home,
          WRANGLER_SEND_METRICS: "false",
          WRANGLER_HIDE_BANNER: "true",
          CLOUDFLARE_CF_FETCH_ENABLED: "false",
        },
        extendEnv: false,
        stdin: "ignore",
        forceKillAfter: "5 seconds",
      },
    ),
  );
  const said: Array<string> = [];
  const host = yield* Deferred.make<string, Error>();
  yield* wrangler.all.pipe(
    Stream.decodeText(),
    Stream.splitLines,
    Stream.runForEach((line) => {
      said.push(line);
      const found = ready.exec(line)?.[1];
      return found === undefined ? Effect.void : Deferred.succeed(host, found);
    }),
    Effect.andThen(
      Effect.suspend(() =>
        Deferred.fail(host, new Error(`wrangler dev ended:\n${said.join("\n")}`)),
      ),
    ),
    Effect.forkScoped,
  );
  return { url: `ws://${yield* Deferred.await(host)}` };
}).pipe(Effect.provide(BunServices.layer), Effect.orDie);
