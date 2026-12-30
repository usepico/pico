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
import { DeviceId, DevicesApi, OfferLink } from "@usepico/devices/api";
import { relay } from "@usepico/relay";
import { RelayApi } from "@usepico/relay/api";
import { type AuthFrame, connect } from "@usepico/device-channel";
import { clientUrl } from "@usepico/relay-channel";
import { server } from "@usepico/server";
import { settings } from "@usepico/settings";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { seedSettings } from "@usepico/settings/testing";
import { connectOver } from "@usepico/server/testing";
import { serve } from "@usepico/relay-service/local";
import { makeProbe } from "./probe.ts";
import { relayProxy } from "./proxy.ts";

const DeskApi = Plugin.api("test/desk", {});

// A setting besides the relay's, whose save must not touch the relay.
const note = {
  key: "test/desk/note",
  title: "Note",
  description: "Any text.",
  schema: Schema.String,
  default: "",
} as const;

type DeskServices = Actions | Uses<typeof DevicesApi.name> | Uses<typeof SettingsApi.name>;

// A plugin of the test's own, which runs the test's action calls.
const makeDesk = Effect.gen(function* () {
  const services = yield* Deferred.make<Context.Context<DeskServices>>();
  const definition = Plugin.define(DeskApi, {
    requires: [KernelApi, DevicesApi, SettingsApi],
    setup: () =>
      Effect.andThen(
        Setting.define(note),
        Hooks.on(
          KernelApi.hooks.started,
          () =>
            Effect.flatMap(Effect.context<DeskServices>(), (given) =>
              Deferred.succeed(services, given),
            ).pipe(Effect.asVoid),
          { stage: "final" },
        ),
      ),
  });
  const run = <A, E>(calls: Effect.Effect<A, E, DeskServices>) =>
    Effect.flatMap(Deferred.await(services), (given) => Effect.provideContext(calls, given));
  return { definition, run };
});

export const boot = (
  root: string,
  url: string | undefined,
  picoServer = server,
  picoDevices = devices,
) =>
  Effect.gen(function* () {
    yield* seedSettings(`${root}/settings`, url === undefined ? {} : { "pico/relay/url": url });
    const desk = yield* makeDesk;
    const probe = yield* makeProbe;
    const plugins = [
      { dir: "settings", definition: settings },
      { dir: "server", definition: picoServer },
      { dir: "devices", definition: picoDevices },
      { dir: "relay", definition: relay },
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
          paths: { data: `${root}/${dir}`, user: `${root}/user`, homedir: `${root}/home` },
        })),
      }),
      scope,
    );
    const status = Context.get(kernel, Kernel.PluginStatuses).find(
      ({ plugin }) => plugin.definition.api.name === RelayApi.name,
    )?.status;
    return {
      status,
      probe,
      offer: desk.run(Actions.call(DevicesApi.actions.offer, {})),
      link: desk.run(Effect.map(Actions.call(DevicesApi.actions.offer, {}), ({ link }) => link)),
      devices: desk.run(Actions.call(DevicesApi.actions.devices, {})),
      watch: Effect.flatMap(Effect.scope, (scope) =>
        desk.run(Actions.subscribe(DevicesApi.actions.watch, {}).pipe(Scope.provide(scope))),
      ),
      url: desk.run(Actions.call(SettingsApi.actions.get, { key: "pico/relay/url" })),
      saveOther: desk.run(
        Actions.call(SettingsApi.actions.save, { set: { [note.key]: "x" }, reset: [] }),
      ),
      // Saves the relay's address while pico runs.
      setUrl: (address: string | null) =>
        desk.run(
          Actions.call(SettingsApi.actions.save, { set: { "pico/relay/url": address }, reset: [] }),
        ),
      revoke: (id: string) =>
        desk.run(Actions.call(DevicesApi.actions.revoke, { id: DeviceId.make(id) })),
      stop: Scope.close(scope, Exit.void),
    };
  }).pipe(Effect.provide(BunFileSystem.layer));

// A pico whose relay is a local one behind a proxy.
export const paired = Effect.gen(function* () {
  const root = yield* tempDir;
  const { url: direct } = yield* serve();
  const proxy = yield* relayProxy(direct);
  const pico = yield* boot(root, proxy.url);
  return { root, proxy, pico, direct };
});

export const dial = (
  link: string,
  auth: (secret: string) => AuthFrame,
  relay?: string,
  hostKey?: Uint8Array,
) =>
  Effect.gen(function* () {
    const {
      secret,
      hostKey: key,
      routes,
    } = yield* Effect.orDie(Schema.decodeEffect(OfferLink)(link));
    const [route] = routes;
    return yield* connect({
      url: clientUrl(relay ?? route.relay, route.serverId),
      hostKey: hostKey ?? key,
      auth: auth(secret),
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

// A phone's client library over the channel, with every frame it receives.
const using = Effect.fnUntraced(function* (socket: Socket.Socket) {
  const frames: Array<string> = [];
  return { ...(yield* connectOver(recorded(socket, frames))), frames };
});

export const pair = (link: string, deviceName = "phone") =>
  Effect.gen(function* () {
    const { socket, reply } = yield* dial(link, (secret) => ({ _tag: "Pair", secret, deviceName }));
    if (reply._tag !== "Paired") return yield* Effect.die("the phone was not paired");
    const credential: Credential = { deviceId: reply.deviceId, token: reply.token };
    return { socket, credential };
  });

export const pairClient = (link: string, deviceName?: string) =>
  Effect.gen(function* () {
    const { socket, credential } = yield* pair(link, deviceName);
    return { ...(yield* using(socket)), credential };
  });

export const resume = (link: string, credential: Credential, relay?: string) =>
  dial(link, () => ({ _tag: "Resume", ...credential }), relay);

export const resumeClient = (link: string, credential: Credential, relay?: string) =>
  Effect.flatMap(resume(link, credential, relay), ({ socket }) => using(socket));

export const rejection = <A, R>(attempt: Effect.Effect<A, { readonly _tag: string }, R>) =>
  Effect.map(Effect.scoped(Effect.flip(attempt)), (error) =>
    "reason" in error ? error.reason : error._tag,
  );

// Collects each log line of what this is provided to, with its cause and annotations.
export const linesInto = (lines: Array<string>) =>
  Logger.layer([Logger.map(Logger.formatLogFmt, (line) => void lines.push(line))]);
