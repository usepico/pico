import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as Query from "effect/ui/Query";
import { ComposerUi, Panel } from "../api.ts";

export class PanelList extends Query.StreamService<PanelList>()("pico/composer-ui/Panels", {
  args: {},
  success: Schema.Array(Panel),
  error: Schema.Never,
}) {}

// The panels hook's value, run again each time the UI plugins change.
export const panels = PanelList.toLayer(
  Effect.map(
    ComposerUi.hooks.panels.runner,
    (run) => () => run(Stream.succeed<ReadonlyArray<Panel>>([])),
  ),
);

// Fires once when its element is on the page: the element stands in for a panel that is not there.
export const Absent = Mount.makeStream(
  "pico/composer-ui/Absent",
  { args: { type: Schema.String } },
  () => Stream.make(undefined),
);
