import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import type { ConnectionState } from "@usepico/ui-desktop/api";
import { Daemon } from "@usepico/ui-desktop/front-end";
import {
  chmod,
  EndpointJson,
  freezableProxy,
  picoHome,
  readFile,
  remove,
  serveRoutes,
  startServer,
  writeFile,
} from "../../../test/daemon.ts";

type Launch = Parameters<typeof Daemon.layer>[0];

// The connection states the view's ConnectionStatus query follows, one take at a time.
const watch = (launch: Launch) =>
  Effect.gen(function* () {
    const origin = yield* serveRoutes(launch);
    const context = yield* Layer.build(
      Daemon.layer(launch, origin).pipe(Layer.provide(FetchHttpClient.layer)),
    );
    const daemon = Context.get(context, Daemon);
    const states = yield* Queue.unbounded<ConnectionState>();
    yield* daemon.state.pipe(
      Stream.runForEach((state) => Queue.offer(states, state)),
      Effect.forkScoped,
    );
    return { next: Queue.take(states) };
  });

const disconnected = (reason: string) => ({ _tag: "Disconnected", reason });

// Moves the test clock on a second at a time, letting other fibers and sockets run in between, until
// take ends.
const advancing = <A>(take: Effect.Effect<A>) =>
  Effect.raceFirst(
    take,
    TestClock.adjust("1 second").pipe(Effect.andThen(Effect.yieldNow), Effect.forever),
  );

// A pico/server behind a proxy that can freeze, and a server.json in another home naming the proxy.
const behindProxy = Effect.gen(function* () {
  const live = yield* picoHome;
  const server = yield* startServer(live.home, live.serverDir);
  const proxy = yield* freezableProxy(server.port);
  const liveFile = yield* readFile(`${live.serverDir}/server.json`);
  const { serverDir } = yield* picoHome;
  const proxied = yield* Schema.encodeEffect(EndpointJson)({
    port: proxy.port,
    token: server.token,
  }).pipe(Effect.orDie);
  yield* writeFile(`${serverDir}/server.json`, proxied);
  return { serverDir, proxy, server, liveFile };
});

describe("the front-end service's connection to pico/server", () => {
  it.effect(
    "connects to the port in server.json, sees pico/server stop, and connects again by itself one second after it comes back",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const first = yield* startServer(home, serverDir);
        const { next } = yield* watch({ _tag: "Home", serverDir });
        expect(yield* next).toStrictEqual({ _tag: "Connecting" });
        const connected = yield* next;
        expect(connected).toMatchObject({ _tag: "Connected", port: expect.any(Number) });

        yield* first.stop;
        expect(yield* next).toStrictEqual(
          disconnected("lost the connection to pico/server: the connection closed with code 1001"),
        );
        yield* TestClock.adjust("1 second");
        expect(yield* next).toStrictEqual(
          disconnected(`pico/server is not running: ${serverDir}/server.json does not exist`),
        );

        const second = yield* startServer(home, serverDir);
        yield* TestClock.adjust("999 millis");
        yield* TestClock.adjust("1 millis");
        expect(yield* next).toStrictEqual(connected);
        yield* second.stop;
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives up opening a websocket to a stopped pico/server within a second of server.json naming another",
    () =>
      Effect.gen(function* () {
        const { serverDir, proxy, server, liveFile } = yield* behindProxy;
        yield* proxy.freeze;
        const { next } = yield* watch({ _tag: "Home", serverDir });
        expect(yield* next).toStrictEqual({ _tag: "Connecting" });
        yield* proxy.accepted;
        yield* writeFile(`${serverDir}/server.json`, liveFile);
        yield* TestClock.adjust("1 second");
        expect(yield* next).toStrictEqual({ _tag: "Connected", port: server.port });
      }).pipe(Effect.scoped),
    5_000,
  );

  it.effect(
    "gives up opening a websocket to a stopped pico/server within a second of its server.json going away",
    () =>
      Effect.gen(function* () {
        const { serverDir, proxy } = yield* behindProxy;
        yield* proxy.freeze;
        const { next } = yield* watch({ _tag: "Home", serverDir });
        expect(yield* next).toStrictEqual({ _tag: "Connecting" });
        yield* proxy.accepted;
        yield* remove(`${serverDir}/server.json`);
        yield* TestClock.adjust("1 second");
        expect(yield* next).toStrictEqual(
          disconnected(`pico/server is not running: ${serverDir}/server.json does not exist`),
        );
      }).pipe(Effect.scoped),
    5_000,
  );

  it.effect(
    "sees a pico/server that stops answering as disconnected, though its socket stays open",
    () =>
      Effect.gen(function* () {
        const { serverDir, proxy } = yield* behindProxy;
        const { next } = yield* watch({ _tag: "Home", serverDir });
        expect(yield* next).toStrictEqual({ _tag: "Connecting" });
        expect(yield* next).toStrictEqual({ _tag: "Connected", port: proxy.port });
        yield* proxy.freeze;
        expect(yield* advancing(next)).toStrictEqual(
          disconnected("lost the connection to pico/server: it stopped answering"),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "explains each server.json it cannot use: missing, damaged, unreadable, or naming a port where no websocket opens",
    () =>
      Effect.gen(function* () {
        const { serverDir } = yield* picoHome;
        const file = `${serverDir}/server.json`;
        const { next } = yield* watch({ _tag: "Home", serverDir });
        expect(yield* next).toStrictEqual({ _tag: "Connecting" });
        expect(yield* next).toStrictEqual(
          disconnected(`pico/server is not running: ${file} does not exist`),
        );
        yield* writeFile(file, "{");
        yield* TestClock.adjust("1 second");
        expect(yield* next).toStrictEqual(
          disconnected(`cannot reach pico/server: ${file} is damaged (it is not JSON)`),
        );
        yield* chmod(file, 0);
        yield* TestClock.adjust("1 second");
        expect(yield* next).toStrictEqual(
          disconnected(`cannot reach pico/server: reading ${file} failed with EACCES`),
        );
        yield* chmod(file, 0o600);
        const port = yield* serveRoutes({ _tag: "NoHome", problem: "unused" }).pipe(
          Effect.map((origin) => Number(new URL(origin).port)),
        );
        yield* writeFile(file, `{"port":${port},"token":"${"t".repeat(43)}"}`);
        yield* TestClock.adjust("1 second");
        expect(yield* next).toStrictEqual(
          disconnected(`cannot reach pico/server on port ${port}: the websocket did not open`),
        );
      }).pipe(Effect.scoped),
  );

  it.effect("shows why it cannot tell where pico/server is, and never tries", () =>
    Effect.gen(function* () {
      const problem = "could not find a home: pass --home <dir> or set PICO_HOME";
      const { next } = yield* watch({ _tag: "NoHome", problem });
      expect(yield* next).toStrictEqual(disconnected(problem));
    }).pipe(Effect.scoped),
  );
});
