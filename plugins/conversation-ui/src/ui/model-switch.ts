import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ModelRef } from "@usepico/models/api";
import { modelLabel, ModelName, readyModels } from "@usepico/models-ui/api";
import { RowView, rowTypes } from "../api.ts";
import styles from "./model-switch.module.css";
import { textLine } from "./row-list.ts";

const decode = Schema.decodeUnknownOption(Schema.Struct({ model: ModelRef }));

const ModelSwitch = Html.component({
  name: "ModelSwitchRow",
  props: RowView(rowTypes.modelSwitch).props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: {
    name: {
      query: ModelName,
      args: ({ props }) =>
        Option.getOrUndefined(
          Option.map(decode(props.row.data), ({ model: { provider, model } }) => ({
            provider,
            model,
          })),
        ),
    },
  },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const data = Option.getOrUndefined(decode(h.props.row.data));
    if (data === undefined) return textLine(h, h.props.row);
    const { model, effort } = data.model;
    const name = Option.getOrElse(AsyncResult.value(h.queries.name), () => model);
    return h.p.class(styles.line).children(`Switched to ${modelLabel(name, effort)}`);
  },
});

export const modelSwitchView = RowView(rowTypes.modelSwitch)
  .toLayer(ModelSwitch)
  .pipe(Layer.provide(readyModels));
