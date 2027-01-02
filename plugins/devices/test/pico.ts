import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunSocket from "@effect/platform-bun/BunSocket";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as Kernel from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import { Actions, Hooks, KernelApi, Plugin, type Uses } from "@usepico/kernel-api";
import { devices } from "@usepico/devices";
import { DeviceId, DevicesApi, OfferLink, type Route } from "@usepico/devices/api";
import { type AuthFrame, connect } from "@usepico/device-channel";
import { server } from "@usepico/server";
import { connectOver } from "@usepico/server/testing";
import { makeProbe, ProbeApi } from "./probe.ts";

const DeskApi = Plugin.api("test/desk", {});
const TransportApi = Plugin.api("test/transport", {});

type DeskServices = Actions | Uses<typeof DevicesApi.name>;

const relayRoute: Route = {
  _tag: "Relay",
  relay: "ws://127.0.0.1:9",
  serverId: Schema.decodeSync(Schema.String.pipe(Schema.brand("ServerId")))(
    "s".repeat(43),
  ) as never,
};

// A plugin of the test's own, which runs the test's action calls.
const makeDesk = Effect.gen(function* () {
  const services = yield* Deferred.make<Context.Context<DeskServices>>();
  const definition = Plugin.define(DeskApi, {
    requires: [KernelApi, DevicesApi],
    setup: () =>
      Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.flatMap(Effect.context<DeskServices>(), (given) =>
            Deferred.succeed(services, given),
          ).pipe(Effect.asVoid),
        { stage: "final" },
      ),
  });
  const run = <A, E>(calls: Effect.Effect<A, E, DeskServices>) =>
    Effect.flatMap(Deferred.await(services), (given) => Effect.provideContext(calls, given));
  return { definition, run };
});

// A transport of the test's own: the routes it adds and, when asked to, a ticket it asks for as pico starts.
const makeTransport = (routes: ReadonlyArray<Route>, ticketAtStart: boolean) =>
  Plugin.define(TransportApi, {
    requires: [KernelApi, DevicesApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(DevicesApi.hooks.routes, (known) => Effect.succeed([...known, ...routes]), {
          stage: "extend",
        });
        if (ticketAtStart)
          yield* Hooks.on(
            KernelApi.hooks.started,
            () => Effect.asVoid(Actions.call(DevicesApi.actions.ticket, {})),
            { stage: "extend" },
          );
      }),
  });

interface Where {
  // The pico home and the user directory, when they are not the temporary ones the test made.
  readonly home?: string;
  readonly homedir?: string;
  // In place of pico/server.
  readonly server?: typeof server;
  // The transport asks for a ticket in its handler of pico/kernel/started.
  readonly ticketAtStart?: boolean;
}

export const boot = (
  root: string,
  routes: ReadonlyArray<Route> = [relayRoute],
  {
    home = root,
    homedir = `${root}/home`,
    server: picoServer = server,
    ticketAtStart = false,
  }: Where = {},
) =>
  Effect.gen(function* () {
    const desk = yield* makeDesk;
    const probe = yield* makeProbe;
    const plugins = [
      { dir: "server", definition: picoServer },
      { dir: "devices", definition: devices },
      { dir: "transport", definition: makeTransport(routes, ticketAtStart) },
      { dir: "probe", definition: probe.definition },
      { dir: "desk", definition: desk.definition },
    ];
    yield* Effect.forEach(plugins, ({ dir }) =>
      FileSystem.FileSystem.use((fs) => fs.makeDirectory(`${root}/${dir}`, { recursive: true })),
    );
    const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
    const kernel = yield* Layer.buildWithScope(
      Kernel.layer({
        plugins: plugins.map(({ dir, ...plugin }) => ({
          ...plugin,
          paths: { data: `${root}/${dir}`, user: `${home}/user`, homedir },
        })),
      }),
      scope,
    );
    const status = Context.get(kernel, Kernel.PluginStatuses).find(
      ({ plugin }) => plugin.definition.api.name === DevicesApi.name,
    )?.status;
    const ticket = desk.run(
      Effect.map(Actions.call(DevicesApi.actions.ticket, {}), ({ url }) => url),
    );
    return {
      status,
      probe,
      offer: desk.run(Actions.call(DevicesApi.actions.offer, {})),
      link: desk.run(Effect.map(Actions.call(DevicesApi.actions.offer, {}), ({ link }) => link)),
      host: desk.run(Actions.call(DevicesApi.actions.host, {})),
      devices: desk.run(Actions.call(DevicesApi.actions.devices, {})),
      watch: Effect.flatMap(Effect.scope, (scope) =>
        desk.run(Actions.subscribe(DevicesApi.actions.watch, {}).pipe(Scope.provide(scope))),
      ),
      revoke: (id: string) =>
        desk.run(Actions.call(DevicesApi.actions.revoke, { id: DeviceId.make(id) })),
      // A websocket URL of a new connection, as a transport asks for it.
      ticket,
      stop: Scope.close(scope, Exit.void),
    };
  }).pipe(Effect.provide(BunFileSystem.layer));

type Pico = Effect.Success<ReturnType<typeof boot>>;

// A pico, and the websocket URL a device reaches it by.
export const booted = Effect.gen(function* () {
  const root = yield* tempDir;
  const pico = yield* boot(root);
  return { root, pico };
});

export const dial = (
  pico: Pick<Pico, "ticket">,
  link: string,
  auth: (secret: string) => AuthFrame,
  hostKey?: Uint8Array,
) =>
  Effect.gen(function* () {
    const offer = yield* Effect.orDie(Schema.decodeEffect(OfferLink)(link));
    return yield* connect({
      url: yield* pico.ticket,
      hostKey: hostKey ?? offer.hostKey,
      auth: auth(offer.secret),
    });
  }).pipe(Effect.provide(BunSocket.layerWebSocketConstructor));

export interface Credential {
  readonly deviceId: string;
  readonly token: string;
}

const recorded = (socket: Socket.Socket, frames: Array<string>) =>
  Socket.make({
    reader: Effect.map(socket.reader, (reader) => ({
      ...reader,
      pull: Effect.tap(reader.pull, (batch) =>
        Effect.sync(() => {
          for (const frame of batch) frames.push(Buffer.from(frame).toString());
        }),
      ),
    })),
    writer: socket.writer,
  });

// A device's client library over the channel, with every frame it receives.
const using = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const frames: Array<string> = [];
  return { ...(yield* connectOver(recorded(socket, frames))), frames };
});

export const pair = (pico: Pico, link: string, deviceName = "phone") =>
  Effect.gen(function* () {
    const { socket, reply } = yield* dial(pico, link, (secret) => ({
      _tag: "Pair",
      secret,
      deviceName,
    }));
    if (reply._tag !== "Paired") return yield* Effect.die("the device was not paired");
    const credential: Credential = { deviceId: reply.deviceId, token: reply.token };
    return { socket, credential, hostName: reply.hostName };
  });

export const pairClient = (pico: Pico, link: string, deviceName?: string) =>
  Effect.gen(function* () {
    const { socket, credential } = yield* pair(pico, link, deviceName);
    return { ...(yield* using(socket)), credential };
  });

// Pairs a device, lets it reach pico/server once, and lets it go, so that nothing of it is left to be done.
export const pairAndLeave = (pico: Pico, link: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const phone = yield* pairClient(pico, link);
      yield* phone.call(ProbeApi.actions.zeros.name, { length: 0 });
      return phone.credential;
    }),
  );

export const resume = (pico: Pico, link: string, credential: Credential) =>
  dial(pico, link, () => ({ _tag: "Resume", ...credential }));

export const resumeClient = (pico: Pico, link: string, credential: Credential) =>
  Effect.flatMap(resume(pico, link, credential), ({ socket }) => using(socket));

export const rejection = <A, R>(attempt: Effect.Effect<A, { readonly _tag: string }, R>) =>
  Effect.map(Effect.scoped(Effect.flip(attempt)), (error) =>
    "reason" in error ? error.reason : error._tag,
  );

// A websocket to a new connection that sends nothing, so that its handshake never ends.
export const idleDevice = (pico: Pico) =>
  Effect.gen(function* () {
    const url = yield* pico.ticket;
    let closed = false;
    let code: number | undefined;
    const opened = Effect.callback<WebSocket>((resume) => {
      const ws = new WebSocket(url);
      ws.onopen = () => resume(Effect.succeed(ws));
      ws.onerror = () => resume(Effect.die("pico/devices did not take the connection"));
      ws.onclose = (event) => {
        closed = true;
        code = event.code;
      };
    });
    yield* Effect.acquireRelease(opened, (ws) => Effect.sync(() => ws.terminate()));
    return { closed: () => closed, code: () => code };
  });

// Collects each log line of what this is provided to, with its cause and annotations.
export const linesInto = (lines: Array<string>) =>
  Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void lines.push(line))]);
