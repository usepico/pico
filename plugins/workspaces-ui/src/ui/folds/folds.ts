import * as Effect from "effect/Effect";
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
    on: Schema.Union([Schema.Boolean, Schema.Literal("flip")]),
  },
}) {}

const with_ = (list: ReadonlyArray<string>, group: string, on: boolean | "flip") =>
  (on === "flip" ? !list.includes(group) : on)
    ? [...new Set([...list, group])]
    : list.filter((each) => each !== group);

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

// A click flips the group in the state, so that two presses before the folds are read again flip it twice.
export const toggled = (kind: "collapsed" | "more", group: string) =>
  SetFold.make({ kind, groups: [group], on: "flip" }).pipe(Command.asNoop);
