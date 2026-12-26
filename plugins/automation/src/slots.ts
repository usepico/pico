import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as WorkflowEngine from "effect/workflow/WorkflowEngine";

export const SlotOptions = Schema.Struct({
  group: Schema.String,
  priority: Schema.optionalKey(Schema.Int),
});
export type SlotOptions = typeof SlotOptions.Type;

// Found by its name, a string that every copy of this module shares.
export class Slots extends Context.Service<
  Slots,
  {
    readonly slot: <A, E, R>(
      name: string,
      options: SlotOptions,
      work: Effect.Effect<A, E, R>,
    ) => Effect.Effect<A, E, R | WorkflowEngine.WorkflowEngine | WorkflowEngine.WorkflowInstance>;
  }
>()("pico/automation/Slots") {}
