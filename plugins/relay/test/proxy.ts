import * as net from "node:net";
import * as Effect from "effect/Effect";

export interface Link {
  readonly role: "control" | "server" | "client";
  readonly connectionId: string | undefined;
  readonly open: () => boolean;
  readonly drop: Effect.Effect<void>;
}

// A TCP proxy in front of a relay that keeps one address while the relay behind it comes and goes, and
// records each websocket dialed through it.
export const relayProxy = (relay: string) =>
  Effect.gen(function* () {
    const { hostname, port } = new URL(relay);
    const links: Array<Link> = [];
    const sockets = new Set<net.Socket>();
    let refused = 0;
    let down = false;
    let quiet: Array<() => void> = [];
    let holding = false;
    let held: Array<() => void> = [];
    const server = net.createServer((near) => {
      near.on("error", () => {});
      if (down) {
        refused++;
        near.destroy();
        return;
      }
      sockets.add(near);
      const far = net.connect(Number(port), hostname);
      const end = () => {
        near.destroy();
        far.destroy();
        sockets.delete(near);
      };
      far.on("error", end).on("close", end);
      near.on("close", end);
      near.once("data", (head) => {
        const target = new URL(head.toString("latin1").split(" ")[1] ?? "", relay).searchParams;
        const connectionId = target.get("connectionId") ?? undefined;
        const role =
          target.get("role") === "client"
            ? "client"
            : connectionId === undefined
              ? "control"
              : "server";
        links.push({
          role,
          connectionId,
          open: () => sockets.has(near),
          drop: Effect.sync(end),
        });
        const forward = () => {
          far.write(head);
          near.pipe(far);
          far.pipe(near);
        };
        if (holding && role === "server") held.push(forward);
        else forward();
        quiet.push(() => {
          near.unpipe(far);
          far.unpipe(near);
          // A paused socket does not report its close.
          near.resume();
          far.resume();
        });
      });
    });
    yield* Effect.acquireRelease(
      Effect.callback<void>((resume) => {
        server.listen(0, "127.0.0.1", () => resume(Effect.void));
      }),
      () =>
        Effect.callback<void>((resume) => {
          for (const socket of sockets) socket.destroy();
          server.close(() => resume(Effect.void));
        }),
    );
    const address = server.address();
    const bound = typeof address === "object" ? address?.port : undefined;
    return {
      url: `ws://127.0.0.1:${bound}`,
      links: (role: Link["role"]) => links.filter((link) => link.role === role),
      open: (role: Link["role"]) => links.filter((link) => link.role === role && link.open()),
      refused: () => refused,
      // Drops every connection and each new one, as a machine whose relay is gone does.
      goDown: Effect.sync(() => {
        down = true;
        for (const socket of sockets) socket.destroy();
      }),
      comeBack: Effect.sync(() => {
        down = false;
      }),
      // Leaves each new connection of pico's for a phone unanswered until they are let through.
      holdServer: Effect.sync(() => {
        holding = true;
      }),
      letNewServerThrough: Effect.sync(() => {
        holding = false;
      }),
      letServerThrough: Effect.sync(() => {
        holding = false;
        for (const forward of held) forward();
        held = [];
      }),
      // Carries nothing more on the connections there are, and leaves them open.
      silence: Effect.sync(() => {
        for (const each of quiet) each();
        quiet = [];
      }),
    };
  });
