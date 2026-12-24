import { assert, describe, it } from "@effect/vitest";
import * as BunSocket from "@effect/platform-bun/BunSocket";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as Queue from "effect/Queue";
import * as TestClock from "effect/testing/TestClock";
import { connect, generateNoiseKeyPair } from "@usepico/relay-channel";
import {
  ConnectionId,
  type Peer,
  relayUrl,
  serverDial,
  serverIdOf,
} from "@usepico/relay-channel/route";
import { upgradeRequest } from "../test/by-hand.ts";
import { dialRaw, type Frame } from "../test/raw-socket.ts";
import * as Local from "./local.ts";
import { type Host, makeRoom } from "./room.ts";

const id = (name: string) => ConnectionId.make(name);

const routeSecret = new Uint8Array(32).fill(1);
const mac = serverIdOf(routeSecret);

const control = (url: string) => dialRaw(serverDial({ relay: url, routeSecret }));
const server = (url: string, connectionId: string) =>
  dialRaw(serverDial({ relay: url, routeSecret }, id(connectionId)));
const client = (url: string, connectionId: string) =>
  dialRaw({
    url: relayUrl(url, mac, { role: "client", connectionId: id(connectionId) }),
  });

it.effect("health, unknown paths, bad ids and missing upgrades are answered over HTTP", () =>
  Effect.gen(function* () {
    const { url } = yield* Local.serve();
    const http = url.replace("ws://", "http://");
    const status = (path: string) =>
      HttpClient.get(`${http}${path}`).pipe(Effect.map((response) => response.status));
    const health = yield* HttpClient.get(`${http}/health`);

    assert.strictEqual(health.status, 200);
    assert.strictEqual(yield* health.text, "ok");
    assert.deepStrictEqual(
      yield* Effect.all([
        status("/ws?serverId=mac&role=client"),
        status("/ws?serverId=mac.local&role=server"),
        status(`/ws?serverId=mac&role=client&connectionId=${"c".repeat(65)}`),
        status("/ws?serverId=mac&role=client&connectionId=a%20b"),
        status("/ws?serverId=mac&role=phone"),
        status("/ws?serverId=mac&role=client&connectionId=c"),
        status("/nope"),
      ]),
      [400, 400, 400, 400, 400, 426, 404],
    );
  }).pipe(Effect.provide(FetchHttpClient.layer)),
);

it.effect("the control socket learns live connections on sync and as clients come and go", () =>
  Effect.gen(function* () {
    const { url } = yield* Local.serve();
    const early = yield* client(url, "early");
    const daemon = yield* control(url);
    assert.deepStrictEqual(yield* daemon.control, { type: "sync", connectionIds: [id("early")] });

    const first = yield* client(url, "phone");
    assert.deepStrictEqual(yield* daemon.control, { type: "connected", connectionId: id("phone") });
    yield* first.close;
    assert.deepStrictEqual(yield* daemon.control, {
      type: "disconnected",
      connectionId: id("phone"),
    });
    yield* early.close;
    assert.deepStrictEqual(yield* daemon.control, {
      type: "disconnected",
      connectionId: id("early"),
    });
  }),
);

it.effect("text and binary frames cross verbatim in both directions and are observed", () =>
  Effect.gen(function* () {
    const observed: Array<Local.ObservedFrame> = [];
    const { url } = yield* Local.serve({ observe: (frame) => observed.push(frame) });
    yield* control(url);
    const phone = yield* client(url, "phone");
    const daemon = yield* server(url, "phone");

    yield* phone.send("hello");
    yield* phone.send(new Uint8Array([0, 1, 255]));
    assert.strictEqual(yield* daemon.next, "hello");
    assert.deepStrictEqual(yield* daemon.next, new Uint8Array([0, 1, 255]));

    yield* daemon.send("world");
    yield* daemon.send(new Uint8Array([9, 8, 7]));
    assert.strictEqual(yield* phone.next, "world");
    assert.deepStrictEqual(yield* phone.next, new Uint8Array([9, 8, 7]));

    assert.deepStrictEqual(
      observed.map(({ role, connectionId, data }) => ({
        role,
        connectionId,
        data: typeof data === "string" ? data : [...data],
      })),
      [
        { role: "client", connectionId: "phone", data: "hello" },
        { role: "client", connectionId: "phone", data: [0, 1, 255] },
        { role: "server", connectionId: "phone", data: "world" },
        { role: "server", connectionId: "phone", data: [9, 8, 7] },
      ],
    );
  }),
);

it.effect("client frames sent before the server data socket arrive in order", () =>
  Effect.gen(function* () {
    const received = yield* Queue.unbounded<Frame>();
    const { url } = yield* Local.serve({
      observe: ({ data }) => Queue.offerUnsafe(received, data),
    });
    const phone = yield* client(url, "phone");
    const sent = Array.from({ length: 200 }, (_, index) => `frame-${index}`);
    yield* Effect.forEach(sent, phone.send);
    yield* Queue.takeN(received, sent.length);

    const daemon = yield* server(url, "phone");
    const flushed = yield* Effect.replicateEffect(daemon.next, 200);
    assert.deepStrictEqual(flushed, sent);

    yield* phone.send("live");
    assert.strictEqual(yield* daemon.next, "live");
  }),
);

it.effect("a client's pending text is limited by its UTF-8 size", () =>
  Effect.gen(function* () {
    const { url } = yield* Local.serve();
    const wide = yield* client(url, "wide");
    yield* wide.send("€".repeat(21_846));
    assert.strictEqual(yield* wide.closed, 1009);
  }),
);

it.effect("a client's pending text counts characters outside the BMP as four bytes", () =>
  Effect.gen(function* () {
    const { url } = yield* Local.serve();
    const wide = yield* client(url, "astral");
    yield* wide.send("😀".repeat(16_385));
    assert.strictEqual(yield* wide.closed, 1009);
  }),
);

it.effect("the room's pending total counts text in UTF-8 bytes", () =>
  Effect.gen(function* () {
    const received = yield* Queue.unbounded<Frame>();
    const { url } = yield* Local.serve({
      observe: ({ data }) => Queue.offerUnsafe(received, data),
    });
    yield* Effect.forEach(
      Array.from({ length: 16 }, (_, index) => `phone-${index}`),
      (connectionId) =>
        Effect.gen(function* () {
          const phone = yield* client(url, connectionId);
          yield* phone.send(new Uint8Array(64 * 1024 - 2));
          yield* Queue.take(received);
        }),
    );
    const overflow = yield* client(url, "overflow");
    yield* overflow.send("€".repeat(11));
    assert.strictEqual(yield* overflow.closed, 1009);
  }),
);

it.effect("the room buffers at most 1 MiB across clients and frees a closed client's share", () =>
  Effect.gen(function* () {
    const received = yield* Queue.unbounded<Frame>();
    const { url } = yield* Local.serve({
      observe: ({ data }) => Queue.offerUnsafe(received, data),
    });
    const fill = (connectionId: string) =>
      Effect.gen(function* () {
        const phone = yield* client(url, connectionId);
        yield* phone.send(new Uint8Array(64 * 1024));
        yield* Queue.take(received);
        return phone;
      });
    const first = yield* fill("phone-0");
    const others = yield* Effect.forEach(
      Array.from({ length: 15 }, (_, index) => `phone-${index + 1}`),
      fill,
    );
    const overflow = yield* client(url, "overflow");
    yield* overflow.send("one byte too many");
    assert.strictEqual(yield* overflow.closed, 1009);

    yield* first.close;
    const late = yield* client(url, "late");
    yield* late.send("fits again");
    yield* Queue.takeN(received, 2);
    const daemon = yield* server(url, "late");
    assert.strictEqual(yield* daemon.next, "fits again");
    for (const phone of others) assert.isFalse(yield* phone.isClosed);
  }),
);

interface FakeSocket {
  readonly peer: Peer;
  tags: ReadonlyArray<string>;
  closed: number | undefined;
  readonly received: Array<Frame>;
}

// Reports no close event for a socket the room closes, as workerd does until the peer answers.
const fakeHost = () => {
  const open = new Set<FakeSocket>();
  const scheduled: Array<() => void> = [];
  const host: Host<FakeSocket> = {
    accept: (socket, tags) => {
      socket.tags = tags;
      open.add(socket);
    },
    sockets: (tag) => [...open].filter((socket) => socket.tags.includes(tag)),
    peer: (socket) => (open.has(socket) ? socket.peer : undefined),
    leave: (socket) => (open.delete(socket) ? socket.peer : undefined),
    send: (socket, frame) => {
      socket.received.push(frame);
    },
    close: (socket, code) => {
      socket.closed = code;
    },
    schedule: (_delay, run) => {
      scheduled.push(run);
    },
  };
  const socket = (peer: Peer): FakeSocket => ({
    peer,
    tags: [],
    closed: undefined,
    received: [],
  });
  return { host, socket, scheduled };
};

it("a room rebuilt over surviving sockets closes clients still awaiting a server with 1012", () => {
  const { host, socket } = fakeHost();
  const room = makeRoom(host);
  const control = socket({ role: "control" });
  const waiting = socket({ role: "client", connectionId: id("phone") });
  const served = socket({ role: "client", connectionId: id("tablet") });
  const data = socket({ role: "server", connectionId: id("tablet") });
  room.open(control, control.peer);
  room.open(waiting, waiting.peer);
  room.open(served, served.peer);
  room.open(data, data.peer);
  room.message(waiting, new Uint8Array([1, 2, 3]));

  const rebuilt = makeRoom(host);

  assert.strictEqual(waiting.closed, 1012, "its buffered handshake did not survive hibernation");
  assert.deepStrictEqual(
    [control.closed, served.closed, data.closed],
    [undefined, undefined, undefined],
  );
  assert.strictEqual(
    control.received.at(-1),
    JSON.stringify({ type: "disconnected", connectionId: "phone" }),
  );
  rebuilt.message(served, "to the server");
  rebuilt.message(data, "to the client");
  assert.deepStrictEqual([data.received, served.received], [["to the server"], ["to the client"]]);
});

describe("a client the room closed that has not answered", () => {
  const phone: Peer = { role: "client", connectionId: id("phone") };
  const server: Peer = { role: "server", connectionId: id("phone") };
  const heard = ({ received }: FakeSocket) =>
    received.map((frame) => {
      assert(typeof frame === "string");
      return JSON.parse(frame);
    });
  const waitingPhone = () => {
    const { host, socket, scheduled } = fakeHost();
    const room = makeRoom(host);
    const join = (peer: Peer) => {
      const joined = socket(peer);
      room.open(joined, peer);
      return joined;
    };
    const control = join({ role: "control" });
    return { room, join, control, waiting: join(phone), scheduled };
  };
  const closedPhone = () => {
    const { waiting: gone, ...rest } = waitingPhone();
    rest.room.close(rest.join(server));
    assert.strictEqual(gone.closed, 1012);
    return { ...rest, gone };
  };

  it("is reported once, also when its answer comes after another took its connection id", () => {
    const { room, join, control, gone } = closedPhone();
    assert.isUndefined(room.refuses(phone), "its connection id is free");
    const next = join(phone);
    const data = join(server);
    room.close(gone);
    assert.deepStrictEqual(
      heard(control).map(({ type }) => type),
      ["sync", "connected", "disconnected", "connected"],
    );
    assert.deepStrictEqual([next.closed, data.closed], [undefined, undefined]);
  });

  it("can no longer make messages wait", () => {
    const { room, join, gone } = closedPhone();
    room.message(gone, new Uint8Array(64 * 1024));
    const next = join(phone);
    room.message(next, new Uint8Array(64 * 1024));
    assert.isUndefined(next.closed);
    assert.strictEqual(join(server).received.length, 1);
  });

  it("causes no nudge, also when another took its connection id", () => {
    const { join, control, scheduled } = closedPhone();
    const [nudge] = scheduled;
    assert(nudge !== undefined);
    join(phone);
    nudge();
    assert.strictEqual(scheduled.length, 2, "only the second client's own nudge is left");
    assert.strictEqual(heard(control).at(-1).type, "connected");
  });

  it("causes no reset after its nudge, also when another took its connection id", () => {
    const { room, join, control, scheduled } = waitingPhone();
    const [nudge] = scheduled;
    assert(nudge !== undefined);
    nudge();
    const reset = scheduled[1];
    assert(reset !== undefined);
    room.close(join(server));
    join(phone);
    reset();
    assert.isUndefined(control.closed);
  });
});

it.effect("a new server data socket replaces the previous one with 1008", () =>
  Effect.gen(function* () {
    const { url } = yield* Local.serve();
    const phone = yield* client(url, "phone");
    const oldServer = yield* server(url, "phone");
    const newServer = yield* server(url, "phone");
    assert.strictEqual(yield* oldServer.closed, 1008);

    yield* phone.send("still routed");
    assert.strictEqual(yield* newServer.next, "still routed");
    assert.isFalse(yield* phone.isClosed, "replacing the server data socket keeps the phone");
  }),
);

it.effect("a client of a relay nobody runs fails with RelayUnreachable", () =>
  Effect.gen(function* () {
    const { url } = yield* Effect.scoped(Local.serve());
    const error = yield* Effect.flip(
      connect({
        relay: url,
        serverId: mac,
        serverKey: generateNoiseKeyPair().publicKey,
        auth: { _tag: "Resume", deviceId: "phone-1", token: "t" },
      }),
    );
    assert.strictEqual(error._tag, "RelayUnreachable");
  }).pipe(Effect.provide(BunSocket.layerWebSocketConstructor)),
);

it.effect("one server data socket closing leaves the clients of other connections open", () =>
  Effect.gen(function* () {
    const { url } = yield* Local.serve();
    const phone = yield* client(url, "phone");
    const tablet = yield* client(url, "tablet");
    const data = yield* server(url, "phone");

    yield* data.close;
    assert.strictEqual(yield* phone.closed, 1012);
    assert.isFalse(yield* tablet.isClosed);
  }),
);

it.effect("60 MiB that a client is slow to read wait for it", () =>
  Effect.gen(function* () {
    const relayed = yield* Queue.unbounded<Frame>();
    const { url } = yield* Local.serve({ observe: ({ data }) => Queue.offerUnsafe(relayed, data) });
    const dial = { url: relayUrl(url, mac, { role: "client", connectionId: id("phone") }) };
    const { hostname, port } = new URL(dial.url);
    const upgraded = yield* Deferred.make<void>();
    const drained = yield* Deferred.make<void>();
    const sent = 3 * 20 * 1024 * 1024;
    let received = 0;
    const phone = yield* Effect.acquireRelease(
      Effect.promise(() =>
        Bun.connect({
          hostname,
          port: Number(port),
          socket: {
            open: (socket) => {
              socket.write(upgradeRequest(dial));
            },
            data: (socket, chunk) => {
              if (received === 0) {
                socket.pause();
                Deferred.doneUnsafe(upgraded, Effect.void);
              }
              received += chunk.length;
              if (received >= sent) Deferred.doneUnsafe(drained, Effect.void);
            },
          },
        }),
      ),
      (socket) => Effect.sync(() => socket.end()),
    );
    yield* Deferred.await(upgraded);
    const data = yield* server(url, "phone");
    yield* Effect.replicateEffect(data.send(new Uint8Array(sent / 3)), 3);
    yield* Queue.takeN(relayed, 3);
    phone.resume();
    yield* Deferred.await(drained);
  }),
);

it.effect(
  "a client nobody serves nudges the control with sync after 10s and resets it 5s later",
  () =>
    Effect.gen(function* () {
      const { url } = yield* Local.serve();
      const daemon = yield* control(url);
      yield* daemon.control;
      yield* client(url, "phone");
      yield* daemon.control;

      yield* TestClock.adjust("10 seconds");
      assert.deepStrictEqual(yield* daemon.control, { type: "sync", connectionIds: [id("phone")] });
      yield* TestClock.adjust("5 seconds");
      assert.strictEqual(yield* daemon.closed, 1011);
    }),
);

it.effect("a client served in time causes no nudge", () =>
  Effect.gen(function* () {
    const { url } = yield* Local.serve();
    const daemon = yield* control(url);
    yield* daemon.control;
    yield* client(url, "phone");
    yield* daemon.control;
    yield* server(url, "phone");

    yield* TestClock.adjust("15 seconds");
    yield* client(url, "tablet");
    assert.deepStrictEqual(
      yield* daemon.control,
      { type: "connected", connectionId: id("tablet") },
      "no sync was sent before the next notification",
    );
    assert.isFalse(yield* daemon.isClosed);
  }),
);
