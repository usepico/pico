// Boots pico/server on a real kernel in temporary data dirs, beside a test plugin whose actions
// show what each client request reached, and reaches it with the client library.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcGroup from "effect/rpc/RpcGroup";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Stream from "effect/Stream";
import * as Kernel from "@usepico/kernel";
import { Action, ActionFailed, Decision, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import loop from "@usepico/loop";
import { modelsPlugin } from "@usepico/models";
import server from "@usepico/server";
import { ServerApi } from "@usepico/server/api";
import { type Endpoint, ProtocolMismatch, readEndpoint, ServerRpcs } from "@usepico/server/client";
import transcript from "@usepico/transcript";
import type { Call } from "@usepico/ui-api";

export const ProbeApi = Plugin.api("test/probe", {
  actions: {
    echo: Action.query({
      description: "Answers the text it gets.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.Struct({ text: Schema.String }),
    }),
    slow: Action.command({
      description: "Runs until it is interrupted.",
      output: Schema.Null,
    }),
    feed: Action.query({
      description: "Streams each value the test publishes, once the test opens the gate.",
      input: Schema.Struct({ name: Schema.String }),
      stream: true,
      output: Schema.String,
    }),
    secret: Action.query({
      description: "Denied by the probe's own action-call handler.",
      stream: true,
      output: Schema.String,
    }),
  },
});

// What the probe's handlers saw: gates the test opens, and deferreds the handlers complete.
export const probeState = Effect.gen(function* () {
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

export const probe = (state: ProbeState) =>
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

type RootsHandler = (roots: ReadonlyArray<Call>) => Effect.Effect<ReadonlyArray<Call>, unknown>;

const onRoots = (handler: RootsHandler) => () =>
  Hooks.on(ServerApi.hooks.roots, handler, { stage: "extend" });

const rootsPlugins = {
  "acme/uiroot": (handler: RootsHandler) =>
    Plugin.define(Plugin.api("acme/uiroot", {}), {
      requires: [ServerApi],
      setup: onRoots(handler),
    }),
  "acme/a": (handler: RootsHandler) =>
    Plugin.define(Plugin.api("acme/a", {}), { requires: [ServerApi], setup: onRoots(handler) }),
  "acme/b": (handler: RootsHandler) =>
    Plugin.define(Plugin.api("acme/b", {}), { requires: [ServerApi], setup: onRoots(handler) }),
  "acme/c": (handler: RootsHandler) =>
    Plugin.define(Plugin.api("acme/c", {}), { requires: [ServerApi], setup: onRoots(handler) }),
};

const rootsPlugin = (name: keyof typeof rootsPlugins, handler: RootsHandler) => ({
  definition: rootsPlugins[name](handler),
  settings: {},
  dir: name.replace("/", "-"),
});

export const appendsRoots = (name: keyof typeof rootsPlugins, calls: ReadonlyArray<unknown>) =>
  rootsPlugin(name, (roots) =>
    // The hook's schema is what rejects a call, so the test hands it values its type rules out.
    Effect.succeed([...roots, ...(calls as ReadonlyArray<Call>)]),
  );

export const failsRoots = (name: keyof typeof rootsPlugins) =>
  rootsPlugin(name, () => Effect.fail("the roots of this plugin are unavailable"));

export const hangsRoots = (name: keyof typeof rootsPlugins, started: Deferred.Deferred<void>) =>
  rootsPlugin(name, () => Effect.andThen(Deferred.succeed(started, undefined), Effect.never));

export const tempDir = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped({ prefix: "pico-server-" }),
).pipe(Effect.provide(BunFileSystem.layer));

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
    const context = yield* Layer.buildWithScope(Kernel.layer({ plugins }), scope);
    const endpoint = yield* readEndpoint(dataDir);
    return { dataDir, endpoint, statuses: Context.get(context, Kernel.PluginStatuses) };
  }).pipe(Effect.provide(BunFileSystem.layer));

export const booted = (others: Others = []) =>
  Effect.gen(function* () {
    const root = yield* tempDir;
    return yield* bootIn(yield* Effect.scope, root, others);
  });

export const withProbe = Effect.gen(function* () {
  const state = yield* probeState;
  const boot = yield* booted([{ definition: probe(state), settings: {}, dir: "probe" }]);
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

// A server that speaks the protocol but answers Initialize with another version.
export const versionDouble = (version: number) =>
  Effect.gen(function* () {
    const http = yield* BunHttpServer.make({ hostname: "127.0.0.1", port: 0 });
    if (http.address._tag === "UnixPathAddress") return yield* Effect.die("not TCP");
    const handlers = ServerRpcs.toLayer({
      Initialize: () => Effect.succeed({ protocolVersion: version }),
      Call: () => Effect.die("the double answers only Initialize"),
      Subscribe: () => Stream.die("the double answers only Initialize"),
    });
    const served = yield* Layer.build(Layer.merge(handlers, RpcSerialization.layerNdjson));
    yield* http.serve(
      yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(ServerRpcs), served),
    );
    return { port: http.address.port, token: "a".repeat(43) };
  });

// Initialize as a client of protocol version 1 sends and decodes it: the answer is protocolVersion
// alone, and a key it does not define is a defect.
class VersionOneRpcs extends RpcGroup.make(
  Rpc.make("Initialize", {
    payload: { protocolVersion: Schema.Int },
    success: Schema.Struct({ protocolVersion: Schema.Int }),
  }).annotate(Rpc.ParseOptions, { onExcessProperty: "error" }),
) {}

export const connectVersionOne = (endpoint: Endpoint) =>
  Effect.gen(function* () {
    const url = `ws://127.0.0.1:${endpoint.port}/rpc?token=${endpoint.token}`;
    const socket = Layer.effect(
      Socket.Socket,
      Socket.fromWebSocket(
        Effect.acquireRelease(
          Effect.sync(() => new WebSocket(url)),
          (ws) => Effect.sync(() => ws.terminate()),
        ),
        { disableReconnects: true },
      ),
    );
    const protocol = yield* Layer.build(
      RpcClient.layerProtocolSocket({ retryPolicy: Schedule.recurs(0) }).pipe(
        Layer.provide(socket),
        Layer.provide(RpcSerialization.layerNdjson),
      ),
    );
    const rpc = yield* Effect.provideContext(RpcClient.make(VersionOneRpcs), protocol);
    const answer = yield* rpc.Initialize({ protocolVersion: 1 });
    if (answer.protocolVersion !== 1)
      return yield* new ProtocolMismatch({ server: answer.protocolVersion, client: 1 });
    return answer;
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

const sse = (events: ReadonlyArray<Record<string, unknown> & { readonly type: string }>) =>
  events.map((data) => `event: ${data.type}\ndata: ${JSON.stringify(data)}\n\n`).join("");

// What Anthropic's Messages endpoint streams for a reply of one text block.
const anthropicReply = (text: string) =>
  sse([
    {
      type: "message_start",
      message: {
        id: "msg_fake",
        type: "message",
        role: "assistant",
        model: "fake",
        content: [],
        stop_reason: null,
        stop_sequence: null,
        usage: { input_tokens: 1, output_tokens: 1 },
      },
    },
    { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
    { type: "content_block_delta", index: 0, delta: { type: "text_delta", text } },
    { type: "content_block_stop", index: 0 },
    {
      type: "message_delta",
      delta: { stop_reason: "end_turn", stop_sequence: null },
      usage: { output_tokens: 1 },
    },
    { type: "message_stop" },
  ]);

// The real pico/models plugin, whose requests to the model provider wait until the test opens the
// gate and are then answered with one text reply.
const gatedModels = (root: string) =>
  Effect.gen(function* () {
    const asked = Promise.withResolvers<void>();
    const gate = Promise.withResolvers<void>();
    const authFile = `${root}/agent.db`;
    yield* Effect.promise(async () => {
      const auth = await AuthStorage.create(authFile, { copilotBillingProbe: false });
      await auth.credentials.set("anthropic", { type: "api_key", key: "key-1" });
      auth.close();
    });
    const definition = modelsPlugin({
      fetch: async () => {
        asked.resolve();
        await gate.promise;
        return new Response(anthropicReply("done"), {
          headers: { "content-type": "text/event-stream" },
        });
      },
    });
    return {
      models: { definition, settings: { authFile }, dir: "models" },
      asked: Effect.promise(() => asked.promise),
      open: Effect.sync(() => gate.resolve()),
    };
  });

export const withLoop = Effect.gen(function* () {
  const root = yield* tempDir;
  const { models, asked, open } = yield* gatedModels(root);
  const boot = yield* bootIn(yield* Effect.scope, root, [
    { definition: transcript, settings: {}, dir: "transcript" },
    models,
    { definition: loop, settings: {}, dir: "loop" },
  ]);
  return { ...boot, asked, open };
});

// Another listener on the given port of 127.0.0.1, open while the scope is.
export const occupy = (port: number) =>
  Effect.gen(function* () {
    const http = yield* BunHttpServer.make({ hostname: "127.0.0.1", port });
    yield* http.serve(Effect.succeed(HttpServerResponse.text("another listener")));
  });
