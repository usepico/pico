import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import { FoldState, Folds, save } from "./fold-state.ts";

export class FoldsQuery extends Query.StreamService<FoldsQuery>()("pico/workspaces-ui/Folds", {
  success: Folds,
  error: Schema.Never,
}) {}

export class SetFold extends Command.Service<SetFold>()("pico/workspaces-ui/SetFold", {
  args: {
    groups: Schema.Array(Schema.String),
    kind: Schema.Literals(["collapsed", "more"]),
    on: Schema.Boolean,
  },
}) {}

const with_ = (list: ReadonlyArray<string>, group: string, on: boolean) =>
  on ? [...new Set([...list, group])] : list.filter((each) => each !== group);

export const folds = Layer.mergeAll(
  FoldsQuery.toLayer(
    Effect.gen(function* () {
      const state = yield* FoldState;
      return () => SubscriptionRef.changes(state);
    }),
  ),
  SetFold.toLayer(
    Effect.gen(function* () {
      const state = yield* FoldState;
      return ({ groups, kind, on }) =>
        Effect.gen(function* () {
          const next = yield* SubscriptionRef.updateAndGet(state, (now) => ({
            ...now,
            [kind]: groups.reduce((list, group) => with_(list, group, on), now[kind]),
          }));
          if (kind === "collapsed") yield* save(next.collapsed);
        });
    }),
  ),
).pipe(Layer.provide(FoldState.layer));

// The command for a click that flips the group in the one set, from the folds as the tree has them.
export const toggled = (
  kind: "collapsed" | "more",
  group: string,
  folds: AsyncResult.AsyncResult<Folds, unknown>,
) => {
  const { [kind]: list } = AsyncResult.getOrElse<Folds, unknown, Folds>(folds, () => ({
    collapsed: [],
    more: [],
  }));
  return SetFold.make({ kind, groups: [group], on: !list.includes(group) }).pipe(Command.asNoop);
};
