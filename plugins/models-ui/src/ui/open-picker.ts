import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Dismissal from "effect/ui/kit/Dismissal";
import * as UiSchema from "effect/ui/UiSchema";
import { ModelRef } from "@usepico/models/api";
import { type ListedModel, ModelId, type ReadyModels } from "../ready-models.ts";
import { matching, optionAt } from "./choices.ts";
import type { CurrentModel } from "./current-model.ts";

// levels holds the efforts set with the arrow keys and not picked yet; moves counts what brings the
// active row into view, which pointing at a row does not.
export const Open = Schema.Struct({
  query: Schema.String,
  active: Schema.NullOr(ModelId),
  levels: Schema.Array(ModelRef),
  asking: Schema.NullOr(ModelId),
  moves: Schema.Int,
});
type Open = typeof Open.Type;

const Direction = Schema.Literals([1, -1]);

export const Message = UiSchema.TaggedEnum({
  Toggled: {},
  Dismissed: { reason: Dismissal.Reason },
  Listed: {},
  Searched: { query: Schema.String },
  Moved: { by: Direction },
  Leveled: { by: Direction },
  Pointed: { model: ModelId },
  Chosen: { model: Schema.NullOr(ModelId) },
  Picked: { model: ModelRef },
  Switched: {},
  FailedSwitch: { reason: Schema.String },
});

export const idOf = ({ provider, model }: ListedModel): ModelId => ({ provider, model });

export type List = AsyncResult.AsyncResult<
  (typeof ReadyModels.success)["Type"],
  (typeof ReadyModels.error)["Type"]
>;

const pickerOf = (open: Open, current: ModelRef | null, list: List) => {
  const models = Option.getOrElse(AsyncResult.value(list), () => []);
  const options = matching(models, open.query);
  return { models, options, active: optionAt(options, open.active, current) };
};

type CurrentResult = AsyncResult.AsyncResult<typeof CurrentModel.success.Type>;

export const openPicker = ($: {
  readonly model: { readonly open: Open | null };
  readonly queries: { readonly current: CurrentResult; readonly models: List };
}) => {
  const { open } = $.model;
  const current = Option.getOrNull(AsyncResult.value($.queries.current));
  return open === null || current === null
    ? undefined
    : { open, current: current.model, ...pickerOf(open, current.model, $.queries.models) };
};

export type OpenPicker = NonNullable<ReturnType<typeof openPicker>>;
