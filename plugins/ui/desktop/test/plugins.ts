// Builds the plugin fixtures of plugins/ui/test/fixtures with scripts/build-plugin.ts, the one writer
// of the format pico loads from disk, and imports each build's dist/index.js, beside its dist/ui.js.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import { tempDir } from "@usepico/kernel/testing";
import { connectWith, type Transport, unopened } from "@usepico/server/protocol";
import { ui } from "@usepico/ui";
import type { Beside } from "@usepico/ui-page/testing";

const root = `${import.meta.dirname}/../../../..`;
const fixtures = `${import.meta.dirname}/../../test/fixtures`;

const built = (fixture: string, name: string) =>
  Effect.gen(function* () {
    const out = yield* tempDir;
    const version = yield* Effect.promise(async () => {
      const build = Bun.spawn(
        [
          process.execPath,
          `${root}/scripts/build-plugin.ts`,
          `${fixtures}/${fixture}`,
          "--out",
          out,
        ],
        { stdout: "pipe", stderr: "pipe" },
      );
      const [code, stdout, stderr] = await Promise.all([
        build.exited,
        new Response(build.stdout).text(),
        new Response(build.stderr).text(),
      ]);
      if (code !== 0) throw new Error(`building ${fixture} exited ${code}: ${stderr}`);
      return stdout.trim();
    });
    const module: { readonly default: Beside["definition"] } = yield* Effect.promise(
      () => import(`${out}/${version}/dist/index.js`),
    );
    return { name, definition: module.default } satisfies Beside;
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
      const [todo, badUi, fallbackUi, swatchUi] = yield* Effect.all(
        [
          built("todo", "@acme/todo"),
          built("bad-ui", "@acme/bad-ui"),
          built("fallback-ui", "@acme/fallback-ui"),
          built("swatch-a-ui", "@acme/swatch-a-ui"),
        ],
        { concurrency: "unbounded" },
      );
      return { ui: { name: "@usepico/ui", definition: ui }, todo, badUi, fallbackUi, swatchUi };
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
