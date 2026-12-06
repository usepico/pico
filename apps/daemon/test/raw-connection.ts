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

const callOfBytes = (bytes: number) => {
  const call = JSON.stringify({
    _tag: "Request",
    id: "1",
    tag: "Call",
    payload: { action: "plugins_list", input: {} },
    headers: [],
  });
  return `${call}${" ".repeat(bytes - call.length - 1)}\n`;
};

// One websocket message of exactly the given bytes, a Call padded with the spaces ndjson ignores,
// and what the daemon did with it: answered, or closed the connection with a code.
export const sentAlone = (port: number, token: string, bytes: number) =>
  Effect.callback<string>((resume) => {
    const socket = new WebSocket(`${daemonUrl(port)}?token=${encodeURIComponent(token)}`);
    socket.addEventListener("open", () => socket.send(callOfBytes(bytes)), { once: true });
    socket.addEventListener(
      "message",
      () => {
        resume(Effect.succeed("answered"));
        socket.close();
      },
      { once: true },
    );
    socket.addEventListener(
      "close",
      (event) => resume(Effect.succeed(`closed with ${event.code}`)),
      { once: true },
    );
    return Effect.sync(() => socket.close());
  });
