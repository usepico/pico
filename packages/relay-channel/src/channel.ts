import { randomBytes } from "@noble/hashes/utils.js";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import type * as Socket from "effect/socket/Socket";
import { type Admission, AuthFrame, AuthReply, type RejectReason } from "./auth.ts";
import {
  AuthRejected,
  HandshakeFailed,
  HandshakeTimeout,
  type RelayUnreachable,
} from "./connect-error.ts";
import { describe, dial, type Link } from "./link.ts";
import {
  createNoiseInitiator,
  createNoiseResponder,
  type NoiseHandshake,
  type NoiseKeyPair,
} from "./noise/index.ts";
import {
  ConnectionId,
  relayUrl,
  serverDial,
  type ServerId,
  serverIdOf,
  type ServerRoute,
} from "./route.ts";
import { type SealedSocket, sealedSocket } from "./sealed-socket.ts";

const handshakeDeadline = Duration.seconds(15);
const maxAuthBytes = 4096;
const noPayload = new Uint8Array(0);
const prologue = (serverId: ServerId) => new TextEncoder().encode(`usepico-relay:${serverId}`);

const authFrame = Schema.fromJsonString(AuthFrame);
const authReply = Schema.fromJsonString(AuthReply);

const failed = (error: unknown) => new HandshakeFailed({ detail: describe(error) });
const attempt = <A>(step: () => A) => Effect.try({ try: step, catch: failed });

// Runs the handshake in a scope of its own, so a connection that fails or runs out of time closes at
// once, not when the caller's scope does.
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
  Effect.flatMap(Effect.mapError(channel.takeText(maxAuthBytes), failed), (text) =>
    // A schema error quotes the text, and with it a credential.
    Schema.decodeEffect(schema)(text).pipe(
      Effect.mapError(() => new HandshakeFailed({ detail: "the auth message is malformed" })),
    ),
  );

export interface ConnectOptions {
  readonly relay: string;
  readonly serverId: ServerId;
  readonly serverKey: Uint8Array;
  readonly auth: AuthFrame;
}

export interface Connected {
  readonly socket: Socket.Socket;
  readonly reply: Admission;
}

export const connect = ({
  relay,
  serverId,
  serverKey,
  auth,
}: ConnectOptions): Effect.Effect<
  Connected,
  RelayUnreachable | HandshakeTimeout | HandshakeFailed | AuthRejected,
  Scope.Scope | Socket.WebSocketConstructor
> =>
  withinDeadline((scope) =>
    Effect.gen(function* () {
      const connectionId = ConnectionId.make(Base64Url.encode(randomBytes(16)));
      const link = yield* dial(relayUrl(relay, serverId, { role: "client", connectionId }));
      const noise = yield* attempt(() =>
        createNoiseInitiator({ remoteStatic: serverKey, prologue: prologue(serverId) }),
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

export interface AcceptOptions extends ServerRoute {
  readonly keyPair: NoiseKeyPair;
  readonly connectionId: ConnectionId;
}

export interface Accepted {
  readonly auth: AuthFrame;
  readonly admit: (reply: Admission) => Effect.Effect<Socket.Socket, Socket.SocketError>;
  readonly reject: (reason: RejectReason) => Effect.Effect<void, Socket.SocketError>;
}

export const accept = ({
  keyPair,
  connectionId,
  ...route
}: AcceptOptions): Effect.Effect<
  Accepted,
  RelayUnreachable | HandshakeTimeout | HandshakeFailed,
  Scope.Scope | Socket.WebSocketConstructor
> =>
  withinDeadline((scope) =>
    Effect.gen(function* () {
      const { url, headers } = serverDial(route, connectionId);
      const link = yield* dial(url, { headers });
      const noise = yield* attempt(() =>
        createNoiseResponder({
          localStatic: keyPair,
          prologue: prologue(serverIdOf(route.routeSecret)),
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
        admit: (admission) => Effect.as(reply(admission), channel.socket),
        reject: (reason) =>
          Effect.andThen(reply({ _tag: "Rejected", reason }), Scope.close(scope, Exit.void)),
      };
    }),
  );
