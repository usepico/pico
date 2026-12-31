// A TCP proxy between the window and pico/server, whose connections a test drops the way a failing
// network does.
import { once } from "node:events";
import net from "node:net";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { Endpoint } from "@usepico/server/protocol";

const EndpointJson = Schema.fromJsonString(Endpoint);

const serverJsonIn = (home: string) => `${home}/data/@usepico/server/server.json`;

// Proxies the pico/server running on home, and answers with a home whose window connects through
// the proxy. holdAnswers keeps what pico/server sends from the window until drop, and holdRequests
// what the window sends from pico/server; slow delays both ways; drop closes every connection and lets the next ones through; cut closes them and refuses new ones until restore.
export const droppingProxy = (home: string) =>
  Effect.gen(function* () {
    const running = yield* Effect.promise(() => Bun.file(serverJsonIn(home)).text());
    const { port, token } = yield* Schema.decodeEffect(EndpointJson)(running);
    const sockets = new Set<net.Socket>();
    let holding = false;
    let holdingRequests = false;
    let refusing = false;
    let delay = 0;
    const traffic = { fromPico: 0, toPico: 0 };
    const run = Effect.runForkWith(yield* Effect.context<never>());
    const later = (send: () => void) => {
      if (delay === 0) send();
      else run(Effect.andThen(Effect.sleep(delay), Effect.sync(send)));
    };
    const destroyAll = () => {
      for (const socket of sockets) socket.destroy();
    };
    const server = yield* Effect.acquireRelease(
      Effect.promise(async () => {
        const listening = net.createServer((client) => {
          if (refusing) {
            client.on("error", () => {});
            client.destroy();
            return;
          }
          const upstream = net.connect(port, "127.0.0.1");
          client.on("data", (bytes) => {
            traffic.toPico += bytes.length;
            later(() => {
              if (!holdingRequests) upstream.write(bytes);
            });
          });
          upstream.on("data", (bytes) => {
            traffic.fromPico += bytes.length;
            later(() => {
              if (!holding) client.write(bytes);
            });
          });
          for (const [socket, other] of [
            [client, upstream],
            [upstream, client],
          ] as const) {
            sockets.add(socket);
            socket.on("error", () => {});
            socket.on("close", () => {
              sockets.delete(socket);
              other.destroy();
            });
          }
        });
        listening.listen(0, "127.0.0.1");
        await once(listening, "listening");
        return listening;
      }),
      (listening) =>
        Effect.sync(() => {
          listening.close();
          destroyAll();
        }),
    );
    const address = server.address();
    if (address === null || typeof address === "string") return yield* Effect.die("not TCP");
    const proxied = yield* Schema.encodeEffect(EndpointJson)({ port: address.port, token });
    const windowHome = yield* tempDir;
    yield* Effect.promise(() => Bun.write(serverJsonIn(windowHome), proxied));
    yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
      fs.symlink(`${home}/page`, `${windowHome}/page`),
    ).pipe(Effect.provide(BunFileSystem.layer));
    return {
      home: windowHome,
      holdAnswers: Effect.sync(() => {
        holding = true;
      }),
      holdRequests: Effect.sync(() => {
        holdingRequests = true;
      }),
      // The bytes each way since the last reset, and a reset to zero.
      traffic: Effect.sync(() => ({ ...traffic })),
      resetTraffic: Effect.sync(() => {
        traffic.fromPico = 0;
        traffic.toPico = 0;
      }),
      // Delays every message by ms each way from now on, as a slow connection does.
      slow: (ms: number) =>
        Effect.sync(() => {
          delay = ms;
        }),
      cut: Effect.sync(() => {
        refusing = true;
        destroyAll();
      }),
      restore: Effect.sync(() => {
        refusing = false;
      }),
      drop: Effect.sync(() => {
        destroyAll();
        holding = false;
        holdingRequests = false;
      }),
    };
  }).pipe(Effect.orDie);
