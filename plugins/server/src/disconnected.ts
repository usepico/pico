import * as Schema from "effect/Schema";

export class Disconnected extends Schema.TaggedError<
  Disconnected,
  { readonly brand: unique symbol }
>()("Disconnected", { detail: Schema.String }) {
  override get message() {
    return `lost the connection to pico/server: ${this.detail}`;
  }
}
