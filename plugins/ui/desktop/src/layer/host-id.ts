import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { loopback } from "@usepico/ui-page/loopback";
import type { HostEndpoint } from "./bridge.ts";

// Asks the pico at the endpoint who it is, once, over the client of pico/server. A pico with pico/devices off, or one that
// does not answer, gives no id and is not asked again.
export const askHostId = (endpoint: HostEndpoint): Promise<string | undefined> =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const { client } = yield* loopback(endpoint).open;
        const outcome = yield* client.call(
          "pico/devices/host",
          {},
          { timeout: Duration.seconds(5) },
        );
        if (outcome._tag !== "Success") return undefined;
        const { output } = outcome;
        return typeof output === "object" &&
          output !== null &&
          "hostId" in output &&
          typeof output.hostId === "string"
          ? output.hostId
          : undefined;
      }),
    ).pipe(Effect.catch(() => Effect.succeed(undefined))),
  );
