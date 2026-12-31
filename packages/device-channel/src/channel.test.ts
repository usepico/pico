import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scheduler from "effect/Scheduler";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import * as TestClock from "effect/testing/TestClock";
import { incompressible } from "../test/bytes.ts";
import {
  client,
  clientUrl,
  flipByte,
  io,
  joined,
  keyPair,
  resume,
  server,
  serverUrl,
  through,
} from "../test/ends.ts";
import { pipeRelay } from "../test/pipe-relay.ts";
import {
  accept,
  type Accepted,
  type AuthFrame,
  connect,
  generateNoiseKeyPair,
  hostIdOf,
} from "./index.ts";
import { createNoiseInitiator, createNoiseResponder, type TransportKeys } from "./noise/index.ts";
import { encodeProtectedRecord } from "./protected-records.ts";

const mebibyte = 1024 * 1024;
const text = (data: string) => new TextEncoder().encode(data);
const holds = (frames: ReadonlyArray<string | Uint8Array>, needle: string) =>
  frames.some((frame) => Buffer.from(frame).includes(needle));
const reject = (reason: "expired" | "unknown" | "revoked") =>
  Effect.flatMap(server, (accepted) => accepted.reject(reason));

describe("a client and a server end", () => {
  it.effect("exchange text and 1 MiB of bytes unchanged, which the relay cannot read", () => {
    const relay = pipeRelay();
    return Effect.gen(function* () {
      const ends = yield* joined;
      const bytes = incompressible(mebibyte);
      for (const [from, to] of [
        [ends.client, ends.server],
        [ends.server, ends.client],
      ] as const)
        for (const message of ["hello", "", "\uFEFFhello", "héllo 😀", bytes]) {
          yield* from.write(message);
          assert.deepStrictEqual([...(yield* to.pull)], [message]);
        }

      for (const frames of [relay.seen.client, relay.seen.server]) {
        assert.isTrue(frames.every((frame) => typeof frame !== "string"));
        assert.isFalse(holds(frames, "hello"));
        assert.isFalse(holds(frames, "the-credential"));
      }
    }).pipe(through(relay));
  });

  it.effect.each<{ readonly auth: AuthFrame }>([
    { auth: resume },
    { auth: { _tag: "Pair", secret: "from-the-link", deviceName: "Ada's phone" } },
  ])("the server end receives the client's $auth._tag frame", ({ auth }) =>
    Effect.gen(function* () {
      const [accepted] = yield* Effect.all(
        [Effect.tap(server, ({ admit }) => admit({ _tag: "Accepted" })), client({ auth })],
        { concurrency: 2 },
      );
      assert.deepStrictEqual(accepted.auth, auth);
    }).pipe(through(pipeRelay())),
  );

  it.effect("the client receives the credential and the host name a Paired reply carries", () =>
    Effect.gen(function* () {
      const paired = {
        _tag: "Paired",
        deviceId: "phone-1",
        token: "for-next-time",
        hostName: "Harbor",
      } as const;
      const [{ reply }] = yield* Effect.all(
        [client(), Effect.flatMap(server, ({ admit }) => admit(paired))],
        { concurrency: 2 },
      );
      assert.deepStrictEqual(reply, paired);
    }).pipe(through(pipeRelay())),
  );

  it.effect("messages that arrive together with the auth reply are not lost", () => {
    const relay = pipeRelay({ atOnce: true });
    const daemon = relay.construct(serverUrl);
    const noise = createNoiseResponder({
      localStatic: keyPair,
      prologue: text(`usepico-device-channel:${hostIdOf(keyPair.publicKey)}`),
    });
    let keys: TransportKeys | undefined;
    daemon.addEventListener("message", ({ data }) => {
      if (keys !== undefined) {
        for (const each of ['{"_tag":"Accepted"}', "one", "two"])
          daemon.send(encodeProtectedRecord("text", text(each), keys.send));
        return;
      }
      assert(data instanceof Uint8Array);
      noise.readMessage(data);
      daemon.send(noise.writeMessage(new Uint8Array(0)));
      keys = noise.split();
    });
    return Effect.gen(function* () {
      const { pull } = yield* io((yield* client()).socket);
      assert.deepStrictEqual([...(yield* pull)], ["one", "two"]);
    }).pipe(through(relay));
  });

  it.effect("messages written as a batch arrive in their order", () =>
    Effect.gen(function* () {
      const [{ socket }, admitted] = yield* Effect.all(
        [client(), Effect.flatMap(server, ({ admit }) => admit({ _tag: "Accepted" }))],
        { concurrency: 2 },
      );
      const { writeAll } = yield* socket.writer;
      yield* writeAll(["one", "two", "three"]);
      const { pull } = yield* admitted.reader;
      const received: Array<string | Uint8Array> = [];
      while (received.length < 3) received.push(...(yield* pull));
      assert.deepStrictEqual(received, ["one", "two", "three"]);
    }).pipe(through(pipeRelay())),
  );

  it.effect("closing the scope a reader was taken in fails its waiting read and hangs up", () => {
    const relay = pipeRelay();
    return Effect.gen(function* () {
      const [{ socket }] = yield* Effect.all(
        [client(), Effect.flatMap(server, ({ admit }) => admit({ _tag: "Accepted" }))],
        { concurrency: 2 },
      );
      const scope = yield* Scope.make();
      const { pull } = yield* Scope.provide(socket.reader, scope);
      const reading = yield* Effect.forkScoped(Effect.flip(pull), { startImmediately: true });
      yield* Scope.close(scope, Exit.void);

      assert.strictEqual((yield* Fiber.join(reading)).reason._tag, "SocketCloseError");
      assert.strictEqual(relay.closedWith("client"), 1000);
      yield* Effect.flip(socket.reader);
    }).pipe(through(relay));
  });

  it.effect("a write after the other end hung up fails", () =>
    Effect.gen(function* () {
      const ends = yield* joined;
      yield* ends.server.write(new Socket.CloseEvent(1000));
      const closed = yield* Effect.flip(ends.client.pull);
      assert.strictEqual(closed.reason._tag, "SocketCloseError");
      const refused = yield* Effect.flip(ends.client.write("late"));
      assert.strictEqual(refused.reason._tag, "SocketWriteError");
    }).pipe(through(pipeRelay())),
  );

  it.effect("a message too large for the relay fails its write, and the channel lives on", () =>
    Effect.gen(function* () {
      const ends = yield* joined;
      const error = yield* Effect.flip(ends.client.write(new Uint8Array(64 * mebibyte + 1)));
      assert.strictEqual(error.reason._tag, "SocketWriteError");
      yield* ends.client.write("next");
      assert.deepStrictEqual([...(yield* ends.server.pull)], ["next"]);
    }).pipe(through(pipeRelay())),
  );
});

describe("connect", () => {
  it.effect.each([
    "wss://relay.test:8443/ws?serverId=secret-id&connectionId=other-id",
    "WS://relay.test/ws?serverId=secret-id&connectionId=other-id",
    "wss://relay.test:99999/ws?serverId=secret-id&connectionId=other-id",
  ])("never puts the query of %s in what it says", (url) =>
    connect({ url, hostKey: keyPair.publicKey, auth: resume }).pipe(
      Effect.flip,
      Effect.provideService(Socket.WebSocketConstructor, (refused) => {
        throw new Error(`WebSocket connection to '${refused}' failed: Failed to connect`);
      }),
      Effect.map((error) => {
        assert(error._tag === "WebSocketNotOpened");
        assert.notInclude(error.message, "secret-id");
        assert.notInclude(error.message, "other-id");
        assert.include(error.message, "failed: Failed to connect");
      }),
    ),
  );

  it.effect("names the host of an address the runtime refuses", () =>
    connect({
      url: "wss://relay.test:8443/ws?serverId=secret-id",
      hostKey: keyPair.publicKey,
      auth: resume,
    }).pipe(
      Effect.flip,
      Effect.provideService(Socket.WebSocketConstructor, () => {
        throw new Error("Failed to connect");
      }),
      Effect.map((error) => {
        assert.strictEqual(
          error.message,
          "cannot open a websocket to relay.test:8443: Failed to connect",
        );
      }),
    ),
  );

  it.effect("closes the websocket it dialed however early it is interrupted", () =>
    Effect.gen(function* () {
      const relay = pipeRelay();
      const dialed: Array<{ readonly readyState: number }> = [];
      for (let yields = 0; yields < 40; yields++) {
        const fiber = yield* Effect.forkChild(
          client().pipe(
            Effect.provideService(Socket.WebSocketConstructor, (url) => {
              const websocket = relay.construct(url);
              dialed.push(websocket);
              return websocket;
            }),
            Effect.scoped,
          ),
        );
        for (let step = 0; step < yields; step++) yield* Effect.yieldNow;
        yield* Fiber.interrupt(fiber);
      }
      assert.isAbove(dialed.length, 0);
      assert.deepStrictEqual(
        dialed.filter((websocket) => websocket.readyState < 2),
        [],
      );
    }).pipe(Effect.provideService(Scheduler.MaxOpsBeforeYield, 1)),
  );

  it.effect("fails with HandshakeFailed on the wrong server key, and sends no auth frame", () => {
    const relay = pipeRelay();
    return Effect.gen(function* () {
      const [connected, accepted] = yield* Effect.all(
        [Effect.flip(client({ key: generateNoiseKeyPair().publicKey })), Effect.flip(server)],
        { concurrency: 2 },
      );
      assert.strictEqual(connected._tag, "HandshakeFailed");
      assert.strictEqual(
        connected.message,
        "the handshake with the other end failed: the connection closed with code 1012: the server disconnected",
      );
      assert.strictEqual(accepted._tag, "HandshakeFailed");
      assert.strictEqual(relay.seen.client.length, 1, "only the first handshake message left");
    }).pipe(through(relay));
  });

  it.effect("fails with HandshakeFailed when the relay alters the server's handshake", () => {
    const relay = pipeRelay({
      alter: (from, data) => [from === "server" ? flipByte(data) : data],
    });
    return Effect.gen(function* () {
      yield* Effect.forkScoped(Effect.flip(server));
      assert.strictEqual((yield* Effect.flip(client()))._tag, "HandshakeFailed");
      assert.strictEqual(relay.seen.client.length, 1);
      assert.strictEqual(relay.closedWith("client"), 1000);
    }).pipe(through(relay));
  });

  it.effect.each(["expired", "unknown", "revoked"] as const)(
    "fails with AuthRejected and the server's reason, %s, and both ends hang up",
    (reason) => {
      const relay = pipeRelay();
      return Effect.gen(function* () {
        const [error] = yield* Effect.all([Effect.flip(client()), reject(reason)], {
          concurrency: 2,
        });
        assert(error._tag === "AuthRejected");
        assert.strictEqual(error.reason, reason);
        assert.strictEqual(relay.closedWith("server"), 1000);
      }).pipe(through(relay));
    },
  );

  it.effect("fails with HandshakeTimeout after 15 seconds when no server end answers", () => {
    const relay = pipeRelay();
    return Effect.gen(function* () {
      const connecting = yield* Effect.forkScoped(Effect.flip(client()), {
        startImmediately: true,
      });
      relay.open("client");
      yield* TestClock.adjust("14 seconds");
      assert.isUndefined(connecting.pollUnsafe());
      yield* TestClock.adjust("1 second");
      assert.strictEqual((yield* Fiber.join(connecting))._tag, "HandshakeTimeout");
      assert.strictEqual(relay.closedWith("client"), 1000);
    }).pipe(through(relay));
  });

  it.effect("fails with WebSocketNotOpened when the websocket does not open in 10 seconds", () => {
    const relay = pipeRelay();
    return Effect.gen(function* () {
      const connecting = yield* Effect.forkScoped(Effect.flip(client()), {
        startImmediately: true,
      });
      yield* TestClock.adjust("10 seconds");
      assert.strictEqual((yield* Fiber.join(connecting))._tag, "WebSocketNotOpened");
    }).pipe(through(relay));
  });

  it.effect("fails with WebSocketNotOpened when the runtime refuses to dial the address", () =>
    client().pipe(
      Effect.flip,
      Effect.provideService(Socket.WebSocketConstructor, () => {
        throw new SyntaxError("Invalid url for WebSocket");
      }),
      Effect.map((error) => {
        assert(error._tag === "WebSocketNotOpened");
        assert.strictEqual(
          error.message,
          "cannot open a websocket to relay.test: Invalid url for WebSocket",
        );
      }),
    ),
  );
});

describe("accept", () => {
  it.effect("takes a websocket that is already open", () => {
    const relay = pipeRelay();
    return Effect.gen(function* () {
      const websocket = relay.construct(serverUrl);
      const [{ reply }] = yield* Effect.all(
        [
          client(),
          Effect.gen(function* () {
            relay.open("server");
            const accepted = yield* accept({ websocket, keyPair });
            return yield* accepted.admit({ _tag: "Accepted" });
          }),
        ],
        { concurrency: 2 },
      );
      assert.deepStrictEqual(reply, { _tag: "Accepted" });
    }).pipe(through(relay));
  });

  it.effect("fails with WebSocketNotOpened for a websocket that is already closed", () => {
    const relay = pipeRelay();
    return Effect.gen(function* () {
      const websocket = relay.construct(serverUrl);
      websocket.close();
      const error = yield* Effect.flip(accept({ websocket, keyPair }));
      assert(error._tag === "WebSocketNotOpened");
      assert.strictEqual(
        error.message,
        "cannot open a websocket: the connection closed with code 1006",
      );
    });
  });

  it.effect("fails with HandshakeTimeout after 15 seconds of a client that says nothing", () => {
    const relay = pipeRelay();
    return Effect.gen(function* () {
      const accepting = yield* Effect.forkScoped(Effect.flip(server), { startImmediately: true });
      relay.open("server");
      yield* TestClock.adjust("15 seconds");
      assert.strictEqual((yield* Fiber.join(accepting))._tag, "HandshakeTimeout");
      assert.strictEqual(relay.closedWith("server"), 1000);
    }).pipe(through(relay));
  });

  it.effect("fails with HandshakeTimeout when the auth frame does not follow the handshake", () => {
    const relay = pipeRelay({
      alter: (from, data, index) => (from === "client" && index === 1 ? [] : [data]),
    });
    return Effect.gen(function* () {
      const accepting = yield* Effect.forkScoped(Effect.flip(server), { startImmediately: true });
      yield* Effect.forkScoped(Effect.flip(client()), { startImmediately: true });
      yield* TestClock.adjust("15 seconds");
      assert.strictEqual((yield* Fiber.join(accepting))._tag, "HandshakeTimeout");
    }).pipe(through(relay));
  });

  const answering = (
    relay: ReturnType<typeof pipeRelay>,
    answer: (accepted: Accepted) => Effect.Effect<unknown, Socket.SocketError>,
  ) =>
    Effect.gen(function* () {
      yield* Effect.forkScoped(Effect.exit(client()), { startImmediately: true });
      return yield* Effect.forkScoped(Effect.exit(answer(yield* server)));
    }).pipe(through(relay));
  const answers = [
    { what: "a rejection", answer: ({ reject }: Accepted) => reject("revoked") },
    { what: "an admission", answer: ({ admit }: Accepted) => admit({ _tag: "Accepted" }) },
  ];

  it.effect.each(answers)("hangs up when $what cannot be sent", ({ answer }) => {
    const relay = pipeRelay({
      alter: (from, data, index) => {
        if (from === "server" && index === 1) throw new Error("the send failed");
        return [data];
      },
    });
    return Effect.gen(function* () {
      const answered = yield* Fiber.join(yield* answering(relay, answer));
      assert(Exit.isFailure(answered));
      assert.strictEqual(relay.closedWith("server"), 1000);
    });
  });

  it.effect.each(answers)("hangs up when interrupted while it sends $what", ({ answer }) => {
    let interrupt = () => {};
    const relay = pipeRelay({
      alter: (from, data, index) => {
        if (from === "server" && index === 1) interrupt();
        return [data];
      },
    });
    return Effect.gen(function* () {
      const fiber = yield* answering(relay, answer);
      interrupt = () => fiber.interruptUnsafe();
      yield* Fiber.await(fiber);
      assert.strictEqual(relay.seen.server.length, 2, "the answer left");
      assert.strictEqual(relay.closedWith("server"), 1000);
    });
  });

  // A client that speaks the protocol by hand, to send what connect never would.
  const byHand = (options: {
    readonly prologue?: string;
    readonly auth: (seal: (kind: "text" | "binary", data: Uint8Array) => Uint8Array) => Uint8Array;
  }) =>
    Effect.gen(function* () {
      const relay = pipeRelay();
      const accepting = yield* server.pipe(
        Effect.result,
        through(relay),
        Effect.forkScoped({ startImmediately: true }),
      );
      const socket = yield* Socket.makeWebSocket(clientUrl).pipe(through(relay));
      const { pull, write } = yield* io(socket);
      const noise = createNoiseInitiator({
        remoteStatic: keyPair.publicKey,
        prologue: text(options.prologue ?? `usepico-device-channel:${hostIdOf(keyPair.publicKey)}`),
      });
      yield* write(noise.writeMessage(new Uint8Array(0)));
      const answer = yield* Effect.exit(pull);
      if (Exit.isSuccess(answer) && typeof answer.value[0] !== "string") {
        noise.readMessage(answer.value[0]);
        const { send } = noise.split();
        yield* write(options.auth((kind, data) => encodeProtectedRecord(kind, data, send)));
      }
      return yield* Fiber.join(accepting);
    });

  const authJson = (deviceName: string) =>
    text(JSON.stringify({ _tag: "Pair", secret: "s", deviceName }));

  it.effect("answers a handshake with the prologue usepico-device-channel:<hostId>", () =>
    Effect.gen(function* () {
      const accepted = yield* byHand({ auth: (seal) => seal("text", authJson("phone")) });
      assert(accepted._tag === "Success");
      assert.deepStrictEqual(accepted.success.auth, {
        _tag: "Pair",
        secret: "s",
        deviceName: "phone",
      });
    }),
  );

  it.effect.each<{ readonly what: string; readonly client: Parameters<typeof byHand>[0] }>([
    {
      what: "a handshake with another prologue",
      client: {
        prologue: "another-relay:id",
        auth: (seal) => seal("text", authJson("phone")),
      },
    },
    {
      what: "an auth record over 4096 bytes",
      client: {
        auth: (seal) =>
          seal("text", authJson(Buffer.from(incompressible(6000)).toString("base64"))),
      },
    },
    {
      what: "an auth record that inflates too far",
      client: { auth: (seal) => seal("text", authJson("a".repeat(100_000))) },
    },
    { what: "a binary auth frame", client: { auth: (seal) => seal("binary", authJson("phone")) } },
    {
      what: "an auth frame that is not UTF-8",
      client: {
        auth: (seal) => {
          const json = authJson("phone");
          json[json.indexOf("p".charCodeAt(0))] = 0xff;
          return seal("text", json);
        },
      },
    },
    {
      what: "an auth frame of an unknown kind",
      client: { auth: (seal) => seal("text", text('{"_tag":"Admin","token":"the-credential"}')) },
    },
  ])("fails with HandshakeFailed on $what", ({ client }) =>
    Effect.gen(function* () {
      const accepted = yield* byHand(client);
      assert(accepted._tag === "Failure");
      assert.strictEqual(accepted.failure._tag, "HandshakeFailed");
      assert.notInclude(accepted.failure.message, "the-credential");
    }),
  );
});
