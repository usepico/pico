import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Socket from "effect/socket/Socket";
import { connect } from "@usepico/device-channel";
import { clientUrl, ServerId } from "@usepico/relay-channel";

export interface PhoneInput {
  readonly relay: string;
  readonly serverId: string;
  readonly serverKey: string;
  readonly token: string;
}

export interface PhoneSaw {
  readonly sent: string;
  readonly echoed: ReadonlyArray<string>;
}

const megabyte = 1024 * 1024;

const digest = (data: string | Uint8Array) =>
  typeof data === "string"
    ? Effect.succeed(data)
    : Effect.promise(async () =>
        Base64Url.encode(
          new Uint8Array(await crypto.subtle.digest("SHA-256", new Uint8Array(data))),
        ),
      );

// A page's phone: it sends "hello" and 1 MiB of random bytes, and reports what comes back.
const phone = ({ relay, serverId, serverKey, token }: PhoneInput): Promise<PhoneSaw> =>
  Effect.gen(function* () {
    const { socket } = yield* connect({
      url: clientUrl(relay, ServerId.make(serverId)),
      hostKey: yield* Effect.fromResult(Base64Url.decode(serverKey)),
      auth: { _tag: "Resume", deviceId: "phone-1", token },
    });
    const { pull } = yield* socket.reader;
    const { write } = yield* socket.writer;
    const bytes = new Uint8Array(megabyte);
    for (let at = 0; at < megabyte; at += 65_536)
      crypto.getRandomValues(bytes.subarray(at, at + 65_536));
    yield* write("hello");
    yield* write(bytes);
    const echoed: Array<string> = [];
    while (echoed.length < 2) for (const frame of yield* pull) echoed.push(yield* digest(frame));
    return { sent: yield* digest(bytes), echoed };
  }).pipe(Effect.scoped, Effect.provide(Socket.layerWebSocketConstructorGlobal), Effect.runPromise);

Object.assign(globalThis, { phone });
