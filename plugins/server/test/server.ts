// Boots pico/server on a real kernel in temporary data dirs, beside a test plugin whose actions
// show what each client request reached, and reaches it with the client library.
import * as net from "node:net";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as Kernel from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import { Action, ActionFailed, Decision, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import server from "@usepico/server";
import { type Endpoint, readEndpoint, ServerRpcs } from "@usepico/server/client";
import { connectWith, unopened } from "@usepico/server/protocol";

const ProbeApi = Plugin.api("test/probe", {
  actions: {
    echo: Action.define({
      description: "Answers the text it gets.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ text: Schema.String }),
    }),
    slow: Action.define({
      description: "Runs until it is interrupted.",
      output: Schema.Null,
    }),
    feed: Action.define({
      description: "Streams each value the test publishes, once the test opens the gate.",
      input: Schema.Struct({ name: Schema.String }),
      stream: true,
      output: Schema.String,
    }),
    secret: Action.define({
      description: "Denied by the probe's own action-call handler.",
      stream: true,
      output: Schema.String,
    }),
  },
});

// What the probe's handlers saw: gates the test opens, and deferreds the handlers complete.
const probeState = Effect.gen(function* () {
  return {
    gate: yield* Deferred.make<void>(),
    published: yield* PubSub.unbounded<string>(),
    slowStarted: yield* Deferred.make<void>(),
    slowInterrupted: yield* Deferred.make<void>(),
    feedStarted: yield* Queue.unbounded<string>(),
    feedSetUp: yield* Queue.unbounded<string>(),
    feedClosed: yield* Queue.unbounded<string>(),
  };
});
export type ProbeState = Effect.Success<typeof probeState>;

const probe = (state: ProbeState) =>
  Plugin.define(ProbeApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          KernelApi.hooks["action-call"],
          (value) =>
            Effect.succeed(
              value.call.action === ProbeApi.actions.secret.name
                ? { call: value.call, decision: Decision.block("the probe keeps its secret") }
                : value,
            ),
          { stage: "extend" },
        );
        return {
          echo: { run: ({ text }) => Effect.succeed({ text }) },
          slow: {
            run: () =>
              Effect.andThen(Deferred.succeed(state.slowStarted, undefined), Effect.never).pipe(
                Effect.onInterrupt(() => Deferred.succeed(state.slowInterrupted, undefined)),
              ),
          },
          feed: {
            run: ({ name }) =>
              Effect.gen(function* () {
                yield* Queue.offer(state.feedStarted, name);
                yield* Deferred.await(state.gate).pipe(
                  Effect.onInterrupt(() => Queue.offer(state.feedClosed, name)),
                );
                const items = yield* PubSub.subscribe(state.published);
                yield* Effect.addFinalizer(() => Queue.offer(state.feedClosed, name));
                yield* Queue.offer(state.feedSetUp, name);
                return Stream.map(Stream.fromSubscription(items), (text) => `${name}: ${text}`);
              }),
          },
          secret: { run: () => Effect.fail(ActionFailed.failed("unreachable")) },
        };
      }),
  });

type Others = ReadonlyArray<
  Pick<Kernel.Enabled, "definition" | "settings"> & { readonly dir: string }
>;

// Boots the kernel into scope, and reads the server.json that pico/server wrote during the boot.
export const bootIn = (scope: Scope.Scope, root: string, others: Others = []) =>
  Effect.gen(function* () {
    const dataDir = `${root}/server`;
    const pathsIn = (data: string) => ({ data, user: `${root}/user`, homedir: `${root}/home` });
    const fs = yield* FileSystem.FileSystem;
    const plugins = [
      { definition: server, settings: {}, paths: pathsIn(dataDir) },
      ...others.map(({ dir, ...plugin }) => ({ ...plugin, paths: pathsIn(`${root}/${dir}`) })),
    ];
    yield* Effect.forEach(
      plugins,
      (plugin) => fs.makeDirectory(plugin.paths.data, { recursive: true }),
      { discard: true },
    );
    yield* Layer.buildWithScope(Kernel.layer({ plugins }), scope);
    return { dataDir, endpoint: yield* readEndpoint(dataDir) };
  }).pipe(Effect.provide(BunFileSystem.layer));

export const withProbe = Effect.gen(function* () {
  const state = yield* probeState;
  const boot = yield* bootIn(yield* Effect.scope, yield* tempDir, [
    { definition: probe(state), settings: {}, dir: "probe" },
  ]);
  return { ...boot, state };
});

// Bun's fetch goes through the proxy that HTTP_PROXY or ALL_PROXY names unless proxy is false.
const direct: BunFetchRequestInit = { redirect: "manual", proxy: false };

export const statusOf = (port: number, path: string) =>
  HttpClient.get(`http://127.0.0.1:${port}${path}`).pipe(
    Effect.map((response) => response.status),
    Effect.scoped,
    Effect.provideService(FetchHttpClient.RequestInit, direct),
    Effect.provide(FetchHttpClient.layer),
  );

export const refused = (port: number) =>
  Effect.map(Effect.exit(statusOf(port, "/")), Exit.isFailure);

export const modeOf = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(path)).pipe(
    Effect.map((info) => info.mode & 0o777),
    Effect.provide(BunFileSystem.layer),
  );

export const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const writeFile = (path: string, text: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, text)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const chmod = (path: string, mode: number) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, mode)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const fileText = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)).pipe(
    Effect.provide(BunFileSystem.layer),
  );

export const request = (id: string, tag: string, payload: Record<string, unknown>) => ({
  _tag: "Request",
  id,
  tag,
  payload,
  headers: [],
});

// Sends each line as one websocket frame and collects the server's NDJSON answers until the
// answer to every request id has arrived, so a test can send what the client library never would.
export const rawExits = (endpoint: Endpoint, requests: ReadonlyArray<Record<string, unknown>>) =>
  Effect.callback<ReadonlyArray<unknown>>((resume) => {
    const answers: Array<unknown> = [];
    const ws = new WebSocket(`ws://127.0.0.1:${endpoint.port}/rpc?token=${endpoint.token}`);
    let text = "";
    ws.onopen = () => {
      for (const request of requests) ws.send(`${JSON.stringify(request)}\n`);
    };
    ws.onmessage = (event) => {
      text += String(event.data);
      const lines = text.split("\n");
      text = lines.pop() ?? "";
      for (const line of lines) if (line !== "") answers.push(JSON.parse(line));
      if (answers.length >= requests.length) {
        ws.terminate();
        resume(Effect.succeed(answers));
      }
    };
    return Effect.sync(() => ws.terminate());
  });

// Opens a websocket, sends each request as one frame, and answers once they are sent. Dropping it
// terminates the socket, so the server sees the connection end with no Interrupt frame before it.
export const rawSocket = (endpoint: Endpoint, requests: ReadonlyArray<Record<string, unknown>>) =>
  Effect.acquireRelease(
    Effect.callback<WebSocket>((resume) => {
      const ws = new WebSocket(`ws://127.0.0.1:${endpoint.port}/rpc?token=${endpoint.token}`);
      ws.onopen = () => {
        for (const request of requests) ws.send(`${JSON.stringify(request)}\n`);
        resume(Effect.succeed(ws));
      };
      ws.onerror = () => resume(Effect.die("the raw websocket did not open"));
      return Effect.sync(() => ws.terminate());
    }),
    (ws) => Effect.sync(() => ws.terminate()),
  ).pipe(Effect.map((ws) => ({ drop: Effect.sync(() => ws.terminate()) })));

// A server that answers pings but never answers Initialize.
export const silentDouble = Effect.gen(function* () {
  const http = yield* BunHttpServer.make({ hostname: "127.0.0.1", port: 0 });
  if (http.address._tag === "UnixPathAddress") return yield* Effect.die("not TCP");
  const handlers = ServerRpcs.toLayer({
    Initialize: () => Effect.never,
    Call: () => Effect.die("the double answers nothing"),
    Subscribe: () => Stream.die("the double answers nothing"),
  });
  const served = yield* Layer.build(Layer.merge(handlers, RpcSerialization.layerNdjson));
  yield* http.serve(
    yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(ServerRpcs), served),
  );
  return { port: http.address.port, token: "a".repeat(43) };
});

// Another listener on the given port of 127.0.0.1, open while the scope is.
export const occupy = (port: number) =>
  Effect.gen(function* () {
    const http = yield* BunHttpServer.make({ hostname: "127.0.0.1", port });
    yield* http.serve(Effect.succeed(HttpServerResponse.text("another listener")));
  });

// A client that offers permessage-deflate or no extension, over a TCP proxy that keeps what the
// server sent: the head of its answer to the upgrade, and the bytes of the whole connection.
export const watchedClient = (endpoint: Endpoint, perMessageDeflate: boolean) =>
  Effect.gen(function* () {
    const received: Array<Buffer> = [];
    const proxy = yield* Effect.acquireRelease(
      Effect.callback<net.Server>((resume) => {
        const listener = net.createServer((client) => {
          const upstream = net.connect(endpoint.port, "127.0.0.1");
          upstream.on("data", (chunk: Buffer) => received.push(chunk));
          upstream.on("error", () => client.destroy());
          client.on("error", () => upstream.destroy());
          client.pipe(upstream);
          upstream.pipe(client);
        });
        listener.listen(0, "127.0.0.1", () => resume(Effect.succeed(listener)));
      }),
      (listener) => Effect.sync(() => listener.close()),
    );
    const address = proxy.address();
    if (address === null || typeof address === "string") return yield* Effect.die("not TCP");
    const client = yield* connectWith(
      {
        socket: (url, openTimeout) =>
          Layer.effect(
            Socket.Socket,
            Socket.fromWebSocket(
              Effect.acquireRelease(
                Effect.sync(() => new WebSocket(url, { perMessageDeflate })),
                (socket) => Effect.sync(() => socket.terminate()),
              ),
              { openTimeout, disableReconnects: true },
            ),
          ),
        unopened,
      },
      { ...endpoint, port: address.port },
    );
    return {
      client,
      wire: Effect.sync(() => {
        const bytes = Buffer.concat(received);
        const head = bytes.toString("latin1", 0, bytes.indexOf("\r\n\r\n"));
        return { head, size: bytes.length };
      }),
    };
  });
