import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { ModelRef, ModelsApi } from "@usepico/models/api";
import { Daemon } from "@usepico/ui/client";
import { RowView, rowTypes } from "../api.ts";
import styles from "./model-switch.module.css";
import { textLine } from "./row-list.ts";

// The models of the ready providers, read once for all the rows that show one.
class Models extends Query.Service<Models>()("pico/conversation-ui/Models", {
  success: ModelsApi.actions.list.output,
  error: Schema.String,
  staleTime: Duration.infinity,
}) {}

const models = Models.toLayer(
  Daemon.useSync(
    (daemon) => () =>
      daemon.call(ModelsApi.actions.list, { ready: true }).pipe(
        Effect.retry({
          while: ({ _tag }) => _tag === "Offline",
          schedule: Schedule.spaced("1 second"),
        }),
        Effect.mapError((failed) => (failed._tag === "Failed" ? failed.message : failed.reason)),
      ),
  ),
);

const effortLabels: ReadonlyMap<string, string> = new Map([
  ["minimal", "Minimal"],
  ["low", "Low"],
  ["medium", "Medium"],
  ["high", "High"],
  ["xhigh", "Extra high"],
  ["max", "Max"],
]);

const decode = Schema.decodeUnknownOption(Schema.Struct({ model: ModelRef }));

const ModelSwitch = Html.component({
  name: "ModelSwitchRow",
  props: RowView(rowTypes.modelSwitch).props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { models: { query: Models, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const data = Option.getOrUndefined(decode(h.props.row.data));
    if (data === undefined) return textLine(h, h.props.row);
    const { provider, model, effort } = data.model;
    const listed = Option.getOrUndefined(AsyncResult.value(h.queries.models))?.find(
      (each) => each.provider === provider && each.model === model,
    );
    const name = listed?.name ?? model;
    return h.p
      .class(styles.line)
      .children(
        effort === undefined
          ? `Switched to ${name}`
          : `Switched to ${name} · ${effortLabels.get(effort) ?? effort}`,
      );
  },
});

export const modelSwitchView = RowView(rowTypes.modelSwitch)
  .toLayer(ModelSwitch)
  .pipe(Layer.provide(models));
