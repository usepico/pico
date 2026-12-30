import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";

// The groups the user closed, which the device keeps, and the groups that show every session, which the window
// keeps until it restarts. Every tree on the window reads the same.
export const Folds = Schema.Struct({
  collapsed: Schema.Array(Schema.String),
  more: Schema.Array(Schema.String),
});
export type Folds = typeof Folds.Type;

const key = "pico/workspaces-ui/collapsed";
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

// The storage of the device, null where the browser gives none or refuses it.
const storage = () => {
  try {
    return globalThis.localStorage;
  } catch {
    return null;
  }
};

const load = (): ReadonlyArray<string> => {
  try {
    const raw = storage()?.getItem(key) ?? null;
    return raw === null ? [] : Option.getOrElse(decode(raw), () => []);
  } catch {
    return [];
  }
};

const save = (collapsed: ReadonlyArray<string>) =>
  Effect.try(() => storage()?.setItem(key, encode(collapsed))).pipe(
    Effect.catch((cause) =>
      Effect.logWarning(`the device refused to keep the closed groups: ${String(cause)}`),
    ),
  );

export class FoldState extends Context.Service<FoldState, SubscriptionRef.SubscriptionRef<Folds>>()(
  "pico/workspaces-ui/FoldState",
) {
  static readonly layer = Layer.effect(
    FoldState,
    Effect.suspend(() => SubscriptionRef.make<Folds>({ collapsed: load(), more: [] })),
  );
}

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
