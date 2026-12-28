import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Dismissal from "effect/ui/kit/Dismissal";
import * as UiSchema from "effect/ui/UiSchema";
import { ModelRef } from "@usepico/models/api";
import { type ListedModel, ModelId, type ReadyModels } from "../ready-models.ts";
import { matching, noneId, noneRow, optionAt } from "./choices.ts";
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
export type Open = typeof Open.Type;

const Direction = Schema.Literals([1, -1]);

const menuMessages = {
  Toggled: {},
  Dismissed: { reason: Dismissal.Reason },
  Listed: {},
  Searched: { query: Schema.String },
  Moved: { by: Direction },
  Leveled: { by: Direction },
  Pointed: { model: ModelId },
  Chosen: { model: Schema.NullOr(ModelId) },
  Picked: { model: ModelRef },
};

export const MenuMessage = UiSchema.TaggedEnum(menuMessages);

export const Message = UiSchema.TaggedEnum({
  ...menuMessages,
  Switched: {},
  FailedSwitch: { reason: Schema.String },
});

export const idOf = ({ provider, model }: ListedModel): ModelId => ({ provider, model });

export type List = AsyncResult.AsyncResult<
  (typeof ReadyModels.success)["Type"],
  (typeof ReadyModels.error)["Type"]
>;

// none is the name of the empty choice, which comes first, or null where the menu has none. The active row
// starts at the current model, or at the empty choice while the value is empty.
export const pickerOf = (open: Open, current: ModelRef | null, list: List, none: string | null) => {
  const models = Option.getOrElse(AsyncResult.value(list), () => []);
  const options = matching(none === null ? models : [noneRow(none), ...models], open.query);
  return {
    models,
    options,
    none,
    active: optionAt(options, open.active, current ?? (none === null ? null : noneId)),
  };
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
    : { open, current: current.model, ...pickerOf(open, current.model, $.queries.models, null) };
};

export type OpenPicker = NonNullable<ReturnType<typeof openPicker>>;
