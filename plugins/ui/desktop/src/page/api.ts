import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";

export const probeKey = "probe";

export class Probe extends Query.Service<Probe>()("pico/ui-desktop/Probe", {
  success: Schema.NullOr(Schema.String),
  error: Schema.String,
  staleTime: Duration.infinity,
}) {}

export class WriteProbe extends Command.Service<WriteProbe>()("pico/ui-desktop/WriteProbe", {
  error: Schema.String,
  invalidates: () => [Probe],
}) {}
