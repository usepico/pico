import * as Effect from "effect/Effect";
import * as UserDirectories from "effect/persistence/UserDirectories";
import * as Schema from "effect/Schema";

export class NoHomedir extends Schema.TaggedError<NoHomedir, { readonly brand: unique symbol }>()(
  "NoHomedir",
  { message: Schema.String },
) {}

export const userHome = UserDirectories.UserDirectories.use((directories) => directories.home).pipe(
  Effect.mapError((error) => new NoHomedir({ message: error.reason.description ?? error.message })),
  Effect.provide(UserDirectories.layer),
);
