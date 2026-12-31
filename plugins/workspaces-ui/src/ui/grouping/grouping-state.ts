import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { Grouping } from "../../groups.ts";

const key = "pico/workspaces-ui/grouping";
const decode = Schema.decodeUnknownOption(Grouping);

const storage = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
};

const load = (): Grouping => {
  try {
    return Option.getOrElse(decode(storage()?.getItem(key)), (): Grouping => "workspace");
  } catch {
    return "workspace";
  }
};

class GroupingState extends Context.Service<
  GroupingState,
  SubscriptionRef.SubscriptionRef<Grouping>
>()("pico/workspaces-ui/GroupingState") {
  static readonly layer = Layer.effect(
    GroupingState,
    Effect.suspend(() => SubscriptionRef.make(load())),
  );
}

// The grouping the user chose, which the device keeps and every tree of the window reads.
export class GroupingQuery extends Query.StreamService<GroupingQuery>()(
  "pico/workspaces-ui/Grouping",
  { success: Grouping, error: Schema.Never },
) {}

export class SetGrouping extends Command.Service<SetGrouping>()("pico/workspaces-ui/SetGrouping", {
  args: { grouping: Grouping },
}) {}

export const grouping = Layer.mergeAll(
  GroupingQuery.toLayer(
    Effect.gen(function* () {
      const state = yield* GroupingState;
      return () => SubscriptionRef.changes(state);
    }),
  ),
  SetGrouping.toLayer(
    Effect.gen(function* () {
      const state = yield* GroupingState;
      return ({ grouping }) =>
        SubscriptionRef.set(state, grouping).pipe(
          Effect.andThen(
            Effect.try(() => storage()?.setItem(key, grouping)).pipe(
              Effect.catch((cause) =>
                Effect.logWarning(`the device refused to keep the grouping: ${String(cause)}`),
              ),
            ),
          ),
        );
    }),
  ),
).pipe(Layer.provide(GroupingState.layer));
