import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import { type Admission, AuthFrame, AuthReply, type RejectReason } from "./auth.ts";
import {
  AuthRejected,
  HandshakeFailed,
  HandshakeTimeout,
  type WebSocketNotOpened,
} from "./connect-error.ts";
import { type HostId, hostIdOf } from "./host-id.ts";
import { adopt, describe, dial, type Link } from "./link.ts";
import {
  createNoiseInitiator,
  createNoiseResponder,
  type NoiseHandshake,
  type NoiseKeyPair,
} from "./noise/index.ts";
import { type SealedSocket, sealedSocket } from "./sealed-socket.ts";

const handshakeDeadline = Duration.seconds(15);
const maxAuthBytes = 4096;
const noPayload = new Uint8Array(0);
const prologue = (hostId: HostId) => new TextEncoder().encode(`usepico-device-channel:${hostId}`);

const authFrame = Schema.fromJsonString(AuthFrame);
const authReply = Schema.fromJsonString(AuthReply);

const failed = (error: unknown) => new HandshakeFailed({ detail: describe(error) });
const attempt = <A>(step: () => A) => Effect.try({ try: step, catch: failed });

const withinDeadline = <A, E, R>(
  handshake: (scope: Scope.Closeable) => Effect.Effect<A, E, R>,
): Effect.Effect<A, E | HandshakeTimeout, Exclude<R, Scope.Scope> | Scope.Scope> =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope, "sequential");
    return yield* handshake(scope).pipe(
      Effect.timeoutOrElse({
        duration: handshakeDeadline,
        orElse: () => Effect.fail(new HandshakeTimeout({ after: handshakeDeadline })),
      }),
      Scope.provide(scope),
      Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
    );
  });

const sendHandshake = (link: Link, noise: NoiseHandshake) =>
  attempt(() => link.send(noise.writeMessage(noPayload)));

const receiveHandshake = (link: Link, noise: NoiseHandshake) =>
  Effect.flatMap(Effect.mapError(link.take, failed), (message) =>
    attempt(() => {
      if (typeof message === "string") throw new Error("expected a binary message");
      noise.readMessage(message);
    }),
  );

const takeAuth = <S extends Schema.Codec<unknown, string>>(channel: SealedSocket, schema: S) =>
  Effect.flatMap(Effect.mapError(channel.take(maxAuthBytes), failed), (frame) =>
    // A schema error quotes the frame, and with it a credential.
    Schema.decodeUnknownEffect(schema)(frame).pipe(
      Effect.mapError(() => new HandshakeFailed({ detail: "the auth message is malformed" })),
    ),
  );

export interface ConnectOptions {
  readonly url: string;
  readonly hostKey: Uint8Array;
  readonly auth: AuthFrame;
}

export interface Connected {
  readonly socket: Socket.Socket;
  readonly reply: Admission;
}

// Keep the key pair on the daemon. A client needs only the host's public key, and connect fails at
// the handshake when the host holds another key.
export const connect = ({
  url,
  hostKey,
  auth,
}: ConnectOptions): Effect.Effect<
  Connected,
  WebSocketNotOpened | HandshakeTimeout | HandshakeFailed | AuthRejected,
  Scope.Scope | Socket.WebSocketConstructor
> =>
  withinDeadline((scope) =>
    Effect.gen(function* () {
      const link = yield* dial(url);
      const noise = yield* attempt(() =>
        createNoiseInitiator({ remoteStatic: hostKey, prologue: prologue(hostIdOf(hostKey)) }),
      );
      yield* sendHandshake(link, noise);
      yield* receiveHandshake(link, noise);
      const channel = sealedSocket(link, yield* attempt(() => noise.split()), scope);
      yield* Schema.encodeEffect(authFrame)(auth).pipe(
        Effect.flatMap(channel.write),
        Effect.mapError(failed),
      );
      const reply = yield* takeAuth(channel, authReply);
      if (reply._tag === "Rejected") return yield* new AuthRejected({ reason: reply.reason });
      return { socket: channel.socket, reply };
    }),
  );

export interface AcceptOptions {
  readonly websocket: Socket.WebSocketLike;
  readonly keyPair: NoiseKeyPair;
}

export interface Accepted {
  readonly auth: AuthFrame;
  readonly admit: (reply: Admission) => Effect.Effect<Socket.Socket, Socket.SocketError>;
  readonly reject: (reason: RejectReason) => Effect.Effect<void, Socket.SocketError>;
}

// accept proves nothing about the client: anyone with the public key gets that far. Check auth,
// then call admit or reject. Register your own close for a websocket you create, in the same step
// that creates it: accept closes it with 1000 only once it has started reading, and closing twice
// is harmless. It waits for the websocket to open for at most 10 seconds, inside the 15 second
// handshake deadline. Hand over an already open websocket on a new fiber, in the turn that saw it
// open, so that the client's first frame is not read elsewhere or lost.
export const accept = ({
  websocket,
  keyPair,
}: AcceptOptions): Effect.Effect<
  Accepted,
  WebSocketNotOpened | HandshakeTimeout | HandshakeFailed,
  Scope.Scope
> =>
  withinDeadline((scope) =>
    Effect.gen(function* () {
      const link = yield* adopt(Effect.succeed(websocket));
      const noise = yield* attempt(() =>
        createNoiseResponder({
          localStatic: keyPair,
          prologue: prologue(hostIdOf(keyPair.publicKey)),
        }),
      );
      yield* receiveHandshake(link, noise);
      yield* sendHandshake(link, noise);
      const channel = sealedSocket(link, yield* attempt(() => noise.split()), scope);
      const auth = yield* takeAuth(channel, authFrame);
      const reply = (message: AuthReply) =>
        Schema.encodeEffect(authReply)(message).pipe(Effect.orDie, Effect.flatMap(channel.write));
      return {
        auth,
        admit: (admission) =>
          reply(admission).pipe(
            Effect.as(channel.socket),
            Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
          ),
        reject: (reason) =>
          reply({ _tag: "Rejected", reason }).pipe(Effect.ensuring(Scope.close(scope, Exit.void))),
      };
    }),
  );
