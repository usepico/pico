import * as Schema from "effect/Schema";

export class ProtocolMismatch extends Schema.TaggedError<
  ProtocolMismatch,
  { readonly brand: unique symbol }
>()("ProtocolMismatch", { server: Schema.Int, client: Schema.Int }) {
  override get message() {
    return `pico/server speaks protocol version ${this.server}, and this client speaks version ${this.client}`;
  }
}
