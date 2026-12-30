import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SubscriptionRef from "effect/SubscriptionRef";

// The groups the user closed, which the device keeps, and the groups that show every session, which the window
// keeps until it restarts. Every tree in the window reads the same.
export const Folds = Schema.Struct({
  collapsed: Schema.Array(Schema.String),
  more: Schema.Array(Schema.String),
});
export type Folds = typeof Folds.Type;

const key = "pico/workspaces-ui/collapsed";
const decode = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Array(Schema.String)));
const encode = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));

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

export const save = (collapsed: ReadonlyArray<string>) =>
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
