// Builds the plugin fixtures of plugins/ui/test/fixtures with scripts/build-plugin.ts, the one writer
// of the format pico loads from disk, and imports each build's dist/index.js, beside its dist/ui.js.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { tempDir } from "@usepico/kernel/testing";
import { connectWith, type Transport, unopened } from "@usepico/server/protocol";
import { ui } from "@usepico/ui";
import { type Beside, writeFile } from "@usepico/ui-page/testing";

export const finished = (script: string, ...args: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    const child = Bun.spawn([process.execPath, script, ...args], {
      cwd: `${import.meta.dirname}/../../../..`,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (code !== 0) throw new Error(`${script} exited ${code}: ${stderr}`);
    return stdout;
  });

export const Versions = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

// Builds the fixtures in one process: with one process each, a window that another test file opens
// meanwhile can take over 5 seconds to show anything on a 4-core runner.
export const builtInto = (out: string, fixtures: ReadonlyArray<string>) =>
  finished(
    "scripts/test/build-plugins.ts",
    out,
    ...fixtures.map((fixture) => `plugins/ui/test/fixtures/${fixture}`),
  ).pipe(Effect.flatMap(Schema.decodeEffect(Versions)), Effect.orDie);

const writtenPackage = JSON.stringify({
  name: "@acme/written-ui",
  exports: { ".": "./index.ts", "./ui": "./ui.ts" },
});

// The dist/ui.js that scripts/build-plugin.ts makes of a package whose ./ui is source, for imports
// the lint rules keep out of this repo's own files.
export const uiBuiltFrom = (source: string) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    yield* writeFile(`${dir}/package.json`, writtenPackage);
    yield* writeFile(`${dir}/index.ts`, "export default {};\n");
    yield* writeFile(`${dir}/ui.ts`, source);
    yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
      fs.symlink(
        `${import.meta.dirname}/../../test/fixtures/todo/node_modules`,
        `${dir}/node_modules`,
      ),
    ).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);
    const versions = yield* finished("scripts/test/build-plugins.ts", `${dir}/out`, dir).pipe(
      Effect.flatMap(Schema.decodeEffect(Versions)),
      Effect.orDie,
    );
    return `${dir}/out/@acme/written-ui/${versions["@acme/written-ui"]}/dist/ui.js`;
  });

export class Fixtures extends Context.Service<
  Fixtures,
  {
    readonly ui: Beside;
    readonly todo: Beside;
    readonly badUi: Beside;
    readonly fallbackUi: Beside;
    readonly swatchUi: Beside;
  }
>()("test/Fixtures") {
  static readonly layer = Layer.effect(
    Fixtures,
    Effect.gen(function* () {
      const out = yield* tempDir;
      const versions = yield* builtInto(out, ["todo", "bad-ui", "fallback-ui", "swatch-a-ui"]);
      const built = (name: string) =>
        Effect.gen(function* () {
          const module: { readonly default: Beside["definition"] } = yield* Effect.promise(
            () => import(`${out}/${name}/${versions[name]}/dist/index.js`),
          );
          return { name, definition: module.default } satisfies Beside;
        });
      return {
        ui: { name: "@usepico/ui", definition: ui },
        todo: yield* built("@acme/todo"),
        badUi: yield* built("@acme/bad-ui"),
        fallbackUi: yield* built("@acme/fallback-ui"),
        swatchUi: yield* built("@acme/swatch-a-ui"),
      };
    }),
  );
}

// @usepico/server/client's own transport closes with a Bun-only method that this package's DOM
// types do not have.
export const transport: Transport = {
  socket: (url, openTimeout) =>
    Layer.effect(
      Socket.Socket,
      Socket.fromWebSocket(
        Effect.acquireRelease(
          Effect.sync(() => new WebSocket(url)),
          (socket) => Effect.sync(() => socket.close()),
        ),
        { openTimeout, disableReconnects: true },
      ),
    ),
  unopened,
};

// A client of the pico/server at the endpoint, as an agent outside the window would use.
export const agentAt = (endpoint: { readonly port: number; readonly token: string }) =>
  Effect.gen(function* () {
    const client = yield* Effect.orDie(connectWith(transport, endpoint));
    const call = (action: string, input: Schema.Json) =>
      client.call(action, input).pipe(Effect.orDie);
    return {
      add: (text: string) => call("acme/todo/add", { text }),
      subscriptions: call("acme/todo/subscriptions", {}),
      todos: Effect.orDie(client.subscribe("acme/todo/watch", {})).pipe(
        Effect.flatMap((stream) => Effect.orDie(Stream.runHead(stream))),
      ),
    };
  });
