import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import type { Summary } from "@usepico/automation/api";
import { placeOf, Where } from "../open.ts";
import { Shown } from "../shown.ts";

export const Message = UiSchema.TaggedEnum({
  Ticked: { now: Schema.Int },
  Shown: { shown: Shown },
  OpenedForm: {},
  HandedOver: { payload: Schema.Json },
  ClosedForm: {},
  StartedExecution: { execution: Schema.String },
  ClickedExecution: { execution: Schema.String, where: Where },
  PlacedExecution: { execution: Schema.String, where: Where },
  ToggledFold: { executions: Schema.Array(Schema.String) },
  Pointed: { execution: Schema.NullOr(Schema.String) },
  Focused: { execution: Schema.String },
  Moved: { to: Schema.String },
  SwitchedCrons: { on: Schema.Boolean },
  CronsSaved: { text: Schema.NullOr(Schema.String) },
});

export type H = Html.H<typeof Message.Type>;

export const BarRef = Html.ref("Bar", "button");
export const StartRef = Html.ref("Start", "button");

export const Form = Schema.NullOr(
  Schema.Struct({ no: Schema.Int, payload: Schema.NullOr(Schema.Json) }),
);

export const clicked = (execution: string) => (click: Html.PointerPayload) => {
  const where = placeOf(click);
  return where === undefined ? undefined : Message.ClickedExecution({ execution, where });
};

export const why = (execution: Summary) =>
  execution.status === "failed" && execution.errorLine !== null ? `: ${execution.errorLine}` : "";
