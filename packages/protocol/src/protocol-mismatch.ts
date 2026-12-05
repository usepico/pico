import * as Schema from "effect/Schema";

export class ProtocolMismatch extends Schema.TaggedError<
  ProtocolMismatch,
  { readonly brand: unique symbol }
>()("ProtocolMismatch", { daemon: Schema.Int, client: Schema.Int }) {
  override get message() {
    return `the daemon speaks protocol version ${this.daemon}, and this client speaks version ${this.client}`;
  }
}
