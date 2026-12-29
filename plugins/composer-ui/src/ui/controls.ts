import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { Control, ComposerUi } from "../api.ts";

export class ControlList extends Query.StreamService<ControlList>()("pico/composer-ui/Controls", {
  args: {},
  success: Schema.Array(Control),
  error: Schema.Never,
}) {}

export const controls = ControlList.toLayer(
  Effect.map(
    ComposerUi.hooks.controls.runner,
    (run) => () => run(Stream.succeed<ReadonlyArray<Control>>([])),
  ),
);
