// The plugin fixtures of plugins/ui/test/fixtures, for a pico that runs in the test's process, and a page of
// the window's that holds their front ends.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { connectWith, type Transport, unopened } from "@usepico/server/protocol";
import { keysUi } from "@usepico/keys-ui";
import { ui } from "@usepico/ui";
import { type Beside, startServer } from "@usepico/ui-page/testing";
import { builtPage, type BuiltPage, daemonOf, putPage, rowsOf } from "./page.ts";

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

const fixtures = `${import.meta.dirname}/../../test/fixtures`;

export class Fixtures extends Context.Service<
  Fixtures,
  {
    readonly page: BuiltPage;
    readonly ui: Beside;
    readonly keysUi: Beside;
    readonly todo: Beside;
    readonly badUi: Beside;
    readonly fallbackUi: Beside;
    readonly swatchUi: Beside;
  }
>()("test/Fixtures") {
  static readonly layer = Layer.effect(
    Fixtures,
    Effect.gen(function* () {
      const folders = ["todo", "bad-ui", "fallback-ui", "swatch-a-ui"];
      const page = yield* builtPage({
        hooked: true,
        plugins: {
          ...Object.fromEntries(folders.map((name) => [`@acme/${name}`, `${fixtures}/${name}`])),
          "@usepico/keys-ui": `${import.meta.dirname}/../../../keys-ui`,
        },
      });
      const loaded = (folder: string) =>
        Effect.promise(async () => {
          const module: { readonly default: Beside["definition"] } = await import(
            `${fixtures}/${folder}/src/index.ts`
          );
          return { name: `@acme/${folder}`, definition: module.default } satisfies Beside;
        });
      return {
        page,
        ui: { name: "@usepico/ui", definition: ui },
        keysUi: { name: "@usepico/keys-ui", definition: keysUi },
        todo: yield* loaded("todo"),
        badUi: yield* loaded("bad-ui"),
        fallbackUi: yield* loaded("fallback-ui"),
        swatchUi: yield* loaded("swatch-a-ui"),
      };
    }),
  );
}

// Starts pico/server and plugins in the home, with the page of the fixtures for its windows.
export const startPico = (home: string, serverDir: string, plugins: ReadonlyArray<Beside>) =>
  Effect.gen(function* () {
    const { page } = yield* Fixtures;
    const started = yield* putPage(home, page, rowsOf(plugins));
    return yield* startServer(home, serverDir, [...plugins, daemonOf(Effect.succeed(started))]);
  });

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
