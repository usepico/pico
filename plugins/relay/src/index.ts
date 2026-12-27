import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { ActionFailed, Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { serverIdOf } from "@usepico/relay-channel";
import { ServerApi } from "@usepico/server/api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { RelayApi } from "./api.ts";
import { makeConnections } from "./connections.ts";
import { holdControl } from "./control.ts";
import { openDevices } from "./devices.ts";
import { createIdentity, readIdentity } from "./identity.ts";
import { OfferLink } from "./offer-link.ts";
import { RelayUrl } from "./relay-url.ts";

const urlSetting = {
  key: "pico/relay/url",
  title: "Address",
  description:
    "The relay your phone connects through, such as wss://relay.example. Pico connects to a new address as soon as it is saved and drops the old one; with no address it connects to nothing.",
  schema: Schema.NullOr(RelayUrl),
  default: null,
} as const;

const noRelay =
  "no relay is set: set pico/relay/url, the relay's address, in pico's settings, such as wss://relay.example";

export const relay = Plugin.define(RelayApi, {
  defaultEnabled: false,
  requires: [KernelApi, ServerApi, SettingsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Setting.define(urlSetting);
      const scope = yield* Scope.Scope;
      const data = yield* Paths.data;
      const kept = yield* readIdentity(data);
      const devices = yield* openDevices(data);
      // Before the new identity is written, so that a pico that dies in between does it again.
      if (kept === undefined) yield* devices.unpairAll;
      const { routeSecret, ...keyPair } = kept ?? (yield* createIdentity(data));
      // Everything an address holds, the control connection and the phones' connections, is in the
      // scope of its own, which closes when the address changes.
      const holdRelay = (url: string) =>
        Effect.gen(function* () {
          const route = { relay: url, routeSecret };
          const connections = yield* makeConnections({
            route,
            keyPair,
            devices,
            serverUrl: Effect.map(
              Actions.call(ServerApi.actions.ticket, {}),
              (ticket) => ticket.url,
            ),
          });
          return yield* holdControl(route, connections);
        }).pipe(Effect.scoped);
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.gen(function* () {
            const urls = yield* Setting.changes(urlSetting);
            return yield* Stream.runDrain(
              Stream.switchMap(urls, (url) =>
                url === null ? Stream.never : Stream.fromEffect(holdRelay(url)),
              ),
            );
          }).pipe(Scope.provide(scope), Effect.forkIn(scope), Effect.asVoid),
        { stage: "extend" },
      );
      return {
        offer: {
          run: () =>
            Effect.gen(function* () {
              const url = yield* Setting.get(urlSetting);
              if (url === null) return yield* ActionFailed.failed(noRelay);
              const { secret, expiresAt } = yield* devices.offer;
              const link = yield* Effect.orDie(
                Schema.encodeEffect(OfferLink)({
                  relay: url,
                  serverId: serverIdOf(routeSecret),
                  serverKey: keyPair.publicKey,
                  secret,
                }),
              );
              return { link, expiresAt };
            }),
        },
        devices: { run: () => devices.list },
        watch: { run: () => Effect.succeed(devices.watch) },
        revoke: { run: ({ id }) => Effect.as(devices.revoke(id), null) },
      };
    }),
});

export default relay;
