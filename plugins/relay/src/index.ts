import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { ActionFailed, Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { serverIdOf } from "@usepico/relay-channel";
import { ServerApi } from "@usepico/server/api";
import packageJson from "../package.json" with { type: "json" };
import { RelayApi } from "./api.ts";
import { makeConnections } from "./connections.ts";
import { holdControl } from "./control.ts";
import { openDevices } from "./devices.ts";
import { createIdentity, readIdentity } from "./identity.ts";
import { OfferLink } from "./offer-link.ts";
import { RelayUrl } from "./relay-url.ts";

const Settings = Schema.Struct({ url: Schema.optionalKey(RelayUrl) });

const noRelay = `no relay is set: set url in [plugins."${packageJson.name}"] in pico.toml, such as url = "wss://relay.example"`;

export const relay = Plugin.define(RelayApi, {
  defaultEnabled: false,
  settings: Settings,
  requires: [KernelApi, ServerApi],
  setup: ({ url }) =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const data = yield* Paths.data;
      const kept = yield* readIdentity(data);
      const devices = yield* openDevices(data);
      // Before the new identity is written, so that a pico that dies in between does it again.
      if (kept === undefined) yield* devices.unpairAll;
      const { routeSecret, ...keyPair } = kept ?? (yield* createIdentity(data));
      if (url !== undefined) {
        const route = { relay: url, routeSecret };
        const connections = yield* makeConnections({
          route,
          keyPair,
          devices,
          serverUrl: Effect.map(Actions.call(ServerApi.actions.ticket, {}), (ticket) => ticket.url),
        });
        yield* Hooks.on(
          KernelApi.hooks.started,
          () => Effect.asVoid(Effect.forkIn(holdControl(route, connections), scope)),
          { stage: "extend" },
        );
      }
      return {
        offer: {
          run: () =>
            Effect.gen(function* () {
              if (url === undefined) return yield* ActionFailed.failed(noRelay);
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
