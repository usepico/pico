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
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Kernel from "@pico/kernel";
import { Action, ActionFailed, Decision, Hooks, KernelApi, Plugin } from "@pico/kernel-api";
import loop from "@pico/plugin-loop";
import { modelsPlugin } from "@pico/plugin-models";
import server from "@pico/plugin-server";
import { type Endpoint, readEndpoint, ServerRpcs } from "@pico/plugin-server/client";
import transcript from "@pico/plugin-transcript";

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
        yield* Hooks.on(KernelApi.hooks["action-call"], (value) =>
          Effect.succeed(
            value.call.action === ProbeApi.actions.secret.name
              ? { call: value.call, decision: Decision.block("the probe keeps its secret") }
              : value,
          ),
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

export const tempDir = Effect.flatMap(FileSystem.FileSystem, (fs) =>
  fs.makeTempDirectoryScoped({ prefix: "pico-server-" }),
).pipe(Effect.provide(BunFileSystem.layer));

type Others = ReadonlyArray<
  Pick<Kernel.Enabled, "definition" | "settings"> & { readonly dir: string }
>;

// Every plugin's setup has finished once server.json exists, and nothing else says so.
export const endpointIn = (dataDir: string) =>
  readEndpoint(dataDir).pipe(
    Effect.retry({ while: (error) => error.reason._tag === "NoServerFile" }),
  );

// Boots the kernel into scope, and answers once pico/server has written server.json.
export const bootIn = (scope: Scope.Scope, root: string, others: Others = []) =>
  Effect.gen(function* () {
    const dataDir = `${root}/server`;
    const fs = yield* FileSystem.FileSystem;
    const plugins = [
      { definition: server, settings: {}, dataDir },
      ...others.map(({ dir, ...plugin }) => ({ ...plugin, dataDir: `${root}/${dir}` })),
    ];
    yield* Effect.forEach(plugins, (plugin) => fs.makeDirectory(plugin.dataDir), { discard: true });
    const context = yield* Layer.buildWithScope(Kernel.layer({ plugins }), scope);
    const endpoint = yield* endpointIn(dataDir);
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

// pico/models reads HOME from the environment, so the test's own directory stands in for it.
const homeIn = (dir: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = Bun.env.HOME;
      Bun.env.HOME = dir;
      return before;
    }),
    (before) =>
      Effect.sync(() => {
        if (before === undefined) delete Bun.env.HOME;
        else Bun.env.HOME = before;
      }),
  );

export const withLoop = Effect.gen(function* () {
  const root = yield* tempDir;
  yield* homeIn(root);
  const { models, asked, open } = yield* gatedModels(root);
  const boot = yield* bootIn(yield* Effect.scope, root, [
    { definition: transcript, settings: {}, dir: "transcript" },
    models,
    { definition: loop, settings: {}, dir: "loop" },
  ]);
  return { ...boot, asked, open };
});
