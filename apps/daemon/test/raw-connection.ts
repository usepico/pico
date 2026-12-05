import * as Effect from "effect/Effect";
import { daemonUrl } from "@pico/protocol";

// A websocket that writes Call requests in effect/rpc's ndjson framing itself, so a test knows
// whether the connection was still open when each request left.
export const rawConnection = (port: number, token: string) =>
  Effect.acquireRelease(
    Effect.callback<WebSocket>((resume) => {
      const socket = new WebSocket(`${daemonUrl(port)}?token=${encodeURIComponent(token)}`);
      socket.addEventListener("open", () => resume(Effect.succeed(socket)), { once: true });
      socket.addEventListener(
        "close",
        (event) => resume(Effect.die(new Error(`the raw connection closed with ${event.code}`))),
        { once: true },
      );
    }),
    (socket) => Effect.sync(() => socket.close()),
  ).pipe(
    Effect.map((socket) => {
      let requests = 0;
      let closedWith: number | undefined;
      socket.addEventListener("close", (event) => (closedWith = event.code), { once: true });
      return {
        call: (action: string, input: unknown): boolean => {
          if (socket.readyState !== WebSocket.OPEN) return false;
          requests += 1;
          const payload = { action, input };
          socket.send(
            `${JSON.stringify({ _tag: "Request", id: String(requests), tag: "Call", payload, headers: [] })}\n`,
          );
          return true;
        },
        closedWith: () => closedWith,
      };
    }),
  );
