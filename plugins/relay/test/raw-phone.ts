import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { OfferLink } from "@usepico/devices/api";

// A phone's websocket to the relay that sends nothing, so its handshake never ends.
export const idlePhone = (link: string) =>
  Effect.gen(function* () {
    const {
      routes: [{ relay, serverId }],
    } = yield* Effect.orDie(Schema.decodeEffect(OfferLink)(link));
    const query = new URLSearchParams({
      serverId,
      role: "client",
      connectionId: crypto.randomUUID(),
    });
    let closed = false;
    const opened = Effect.callback<WebSocket>((resume) => {
      const ws = new WebSocket(`${relay}/ws?${query.toString()}`);
      ws.onopen = () => resume(Effect.succeed(ws));
      ws.onerror = () => resume(Effect.die("the relay did not take the phone"));
      ws.onclose = () => {
        closed = true;
      };
    });
    yield* Effect.acquireRelease(opened, (ws) => Effect.sync(() => ws.terminate()));
    return { closed: () => closed };
  });
