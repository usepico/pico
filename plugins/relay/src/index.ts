import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Actions, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { DevicesApi, RelayUrl } from "@usepico/devices/api";
import { serverIdOf } from "@usepico/relay-channel";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { RelayApi } from "./api.ts";
import { makeConnections } from "./connections.ts";
import { holdControl } from "./control.ts";
import { loadRouteSecret } from "./route-secret.ts";

const urlSetting = {
  key: "pico/relay/url",
  title: "Address",
  description:
    "The relay your devices connect through, such as wss://relay.example. Pico connects to a new address as soon as it is saved and drops the old one, with the connections of the devices through it; with no address it connects to nothing.",
  schema: Schema.NullOr(RelayUrl),
  default: null,
} as const;

export const relay = Plugin.define(RelayApi, {
  defaultEnabled: false,
  requires: [KernelApi, DevicesApi, SettingsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Setting.define(urlSetting);
      const scope = yield* Scope.Scope;
      const routeSecret = yield* loadRouteSecret(yield* Paths.data);
      const routeAt = (url: string) =>
        ({ _tag: "Relay", relay: url, serverId: serverIdOf(routeSecret) }) as const;
      yield* Hooks.on(
        DevicesApi.hooks.routes,
        (routes) =>
          Effect.map(Setting.get(urlSetting), (url) =>
            url === null ? routes : [...routes, routeAt(url)],
          ),
        { stage: "extend" },
      );
      // Everything an address holds, the control connection and the devices' connections, is in the
      // scope of its own, which closes when the address changes.
      const holdRelay = (url: string) =>
        Effect.gen(function* () {
          const route = { relay: url, routeSecret };
          const connections = yield* makeConnections({
            route,
            ticketUrl: Effect.map(Actions.call(DevicesApi.actions.ticket, {}), ({ url }) => url),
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
      return {};
    }),
});

export default relay;
