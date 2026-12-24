import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { RejectReason } from "./auth.ts";

export class RelayUnreachable extends Schema.TaggedError<
  RelayUnreachable,
  { readonly brand: unique symbol }
>()("RelayUnreachable", { detail: Schema.String }) {
  override get message() {
    return `cannot reach the relay: ${this.detail}`;
  }
}

export class HandshakeTimeout extends Schema.TaggedError<
  HandshakeTimeout,
  { readonly brand: unique symbol }
>()("HandshakeTimeout", { after: Schema.Duration }) {
  override get message() {
    return `the other end did not finish the handshake within ${Duration.format(this.after)}`;
  }
}

export class HandshakeFailed extends Schema.TaggedError<
  HandshakeFailed,
  { readonly brand: unique symbol }
>()("HandshakeFailed", { detail: Schema.String }) {
  override get message() {
    return `the handshake with the other end failed: ${this.detail}`;
  }
}

export class AuthRejected extends Schema.TaggedError<
  AuthRejected,
  { readonly brand: unique symbol }
>()("AuthRejected", { reason: RejectReason }) {
  override get message() {
    return `the other end rejected the credential: ${this.reason}`;
  }
}
