import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import {
  ActionFailed,
  Actions,
  Hooks,
  KernelApi,
  Paths,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { hostIdOf } from "@usepico/device-channel";
import { ServerApi } from "@usepico/server/api";
import { DevicesApi } from "./api.ts";
import { openDevices } from "./devices.ts";
import { hostNameOf } from "./host-name.ts";
import { createIdentity, readIdentity } from "./identity.ts";
import { listen } from "./listener.ts";
import { OfferLink } from "./offer-link.ts";

const noRoute =
  "no route reaches this pico: run `usepico pair --relay wss://relay.example` to turn on pico/relay and save the relay's address, or turn on pico/relay with enabled = true under [plugins.\"@usepico/relay\"] in pico.toml and set pico/relay/url, the relay's address, in pico's settings";

export const devices = Plugin.define(DevicesApi, {
  requires: [KernelApi, ServerApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const data = yield* Paths.data;
      const home = (yield* Paths.user).replace(/[\\/][^\\/]*$/u, "");
      const homedir = yield* Paths.homedir;
      const kept = yield* readIdentity(data);
      const hostName = hostNameOf(home, homedir);
      const store = yield* openDevices(data, hostName);
      // Before the new identity is written, so that a pico that dies in between does it again.
      if (kept === undefined) yield* store.unpairAll;
      const keyPair = kept ?? (yield* createIdentity(data));
      // Listens only once a transport asks for a ticket, so that a pico with no transport opens no port
      // of its own.
      // A connection asks pico/server for its ticket with the services of the started hook, because the
      // call that asks for the first ticket ends long before the connection does, and a transport may ask
      // inside its own handler of that hook, before this one ran.
      const services =
        yield* Deferred.make<Context.Context<Actions | Uses<typeof ServerApi.name>>>();
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.flatMap(Effect.context<Actions | Uses<typeof ServerApi.name>>(), (given) =>
            Deferred.succeed(services, given),
          ).pipe(Effect.asVoid),
        { stage: "final" },
      );
      const serverUrl = Effect.flatMap(Deferred.await(services), (given) =>
        Effect.provideContext(
          Effect.map(Actions.call(ServerApi.actions.ticket, {}), ({ url }) => url),
          given,
        ),
      );
      const listening = yield* Effect.cached(
        listen({ keyPair, devices: store, serverUrl }).pipe(Scope.provide(scope)),
      );
      return {
        offer: {
          run: () =>
            Effect.gen(function* () {
              const routes = yield* Hooks.run(DevicesApi.hooks.routes, [], { plugins: "all" });
              const [first, ...rest] = routes;
              if (first === undefined) return yield* ActionFailed.failed(noRoute);
              const name = yield* hostName;
              const { secret, expiresAt } = yield* store.offer;
              const link = yield* Effect.orDie(
                Schema.encodeEffect(OfferLink)({
                  hostKey: keyPair.publicKey,
                  secret,
                  routes: [first, ...rest],
                }),
              );
              return { link, expiresAt, hostName: name };
            }),
        },
        host: {
          run: () =>
            Effect.map(hostName, (name) => ({
              hostId: hostIdOf(keyPair.publicKey),
              hostName: name,
            })),
        },
        devices: { run: () => store.list },
        watch: { run: () => Effect.succeed(store.watch) },
        revoke: { run: ({ id }) => Effect.as(store.revoke(id), null) },
        ticket: { run: () => Effect.map(Effect.flatten(listening), (url) => ({ url })) },
      };
    }),
});

export default devices;
