import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { ComposerUi, type Panel as PanelOf } from "../api.ts";
import { Panel } from "../api.ts";

class PanelList extends Query.StreamService<PanelList>()("pico/composer-ui/Panels", {
  args: {},
  success: Schema.Array(Panel),
  error: Schema.Never,
}) {}

export { PanelList };

// The panels hook's value, run again each time the UI plugins change.
export const panels = PanelList.toLayer(
  Effect.map(
    ComposerUi.hooks.panels.runner,
    (run) => () => run(Stream.succeed<ReadonlyArray<PanelOf>>([])),
  ),
);
