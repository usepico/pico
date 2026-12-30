import * as Clock from "effect/Clock";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";

export class Now extends Query.StreamService<Now>()("pico/workspaces-ui/Now", {
  success: Schema.Finite,
  error: Schema.Never,
}) {}

export const clock = Now.toLayer(() =>
  Stream.tick("1 minute").pipe(Stream.mapEffect(() => Clock.currentTimeMillis)),
);
