import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { SettingsUi } from "../api.ts";

export class ControlMap extends Query.StreamService<ControlMap>()("pico/settings-ui/Controls", {
  args: {},
  success: Schema.Record(Schema.String, Schema.String),
  error: Schema.Never,
}) {}

// The controls hook's value, run again each time the UI plugins change.
export const controls = ControlMap.toLayer(
  Effect.map(
    SettingsUi.hooks.controls.runner,
    (run) => () => run(Stream.succeed<Readonly<Record<string, string>>>({})),
  ),
);

export type Supplied = Readonly<Record<string, string>>;

// What the controls hook answered, or null until it has: a type that no plugin supplies yet is not one that
// none supplies.
export const knownSuppliedOf = (result: AsyncResult.AsyncResult<Supplied, never>) =>
  Option.getOrNull(AsyncResult.value(result));

export const suppliedOf = (result: AsyncResult.AsyncResult<Supplied, never>) =>
  Option.getOrElse(AsyncResult.value(result), (): Supplied => ({}));
