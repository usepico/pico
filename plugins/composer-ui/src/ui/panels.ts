import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
import * as Query from "effect/ui/Query";
import type * as Html from "effect/ui/html/Html";
import type { SessionId } from "@usepico/transcript/api";
import { ComposerUi, Control, ControlView, Panel } from "../api.ts";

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

export const controlViews = <Msg>(
  h: Html.H<Msg>,
  session: SessionId,
  listed: ReadonlyArray<Control>,
) =>
  listed.map(({ type }) =>
    ControlView(type).render(h, { key: type, props: { session }, fallback: () => h.span }),
  );
