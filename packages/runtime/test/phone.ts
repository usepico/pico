import * as BunSocket from "@effect/platform-bun/BunSocket";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type AuthFrame, connect } from "@usepico/device-channel";
import { OfferLink } from "@usepico/devices/api";
import { clientUrl } from "@usepico/relay-channel";

export const pairedWith = (link: string, deviceName = "test phone") =>
  Effect.gen(function* () {
    const { hostKey, secret, routes } = yield* Effect.orDie(Schema.decodeEffect(OfferLink)(link));
    const [route] = routes;
    const auth: AuthFrame = { _tag: "Pair", secret, deviceName };
    return yield* connect({ url: clientUrl(route.relay, route.serverId), hostKey, auth }).pipe(
      Effect.map(({ reply }) => reply),
      Effect.catchTag("AuthRejected", (rejected) => Effect.succeed(rejected)),
    );
  }).pipe(Effect.scoped, Effect.provide(BunSocket.layerWebSocketConstructor));
