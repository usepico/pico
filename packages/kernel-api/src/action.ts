import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as JsonSchema from "effect/JsonSchema";
import type * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import type { ActionFailed, Call } from "./call.ts";
import type { Delegate } from "./delegate.ts";
import type { EmptyObject } from "./empty-object.ts";
import type { HandlerServices } from "./handler-services.ts";
import type { ActionName, PluginId } from "./ids.ts";
import type { Checked, Invalid, IsActionName } from "./names.ts";

export type ActionKind = "query" | "command";
type Expose = "eager" | "deferred" | "never";
type JsonCodec = Schema.Codec<unknown, Schema.Json>;

interface SpecFields {
  readonly description: string;
  readonly expose?: Expose;
  readonly session?: boolean;
  readonly name?: string;
  readonly timeout?: Duration.Duration;
  readonly input?: JsonCodec;
  readonly output: JsonCodec;
}

interface QuerySpec extends SpecFields {
  readonly stream?: false;
  readonly replaySafe?: never;
  readonly delegates?: never;
}

interface StreamSpec extends Omit<QuerySpec, "stream" | "expose" | "timeout"> {
  readonly stream: true;
  readonly expose?: never;
  readonly timeout?: never;
}

interface CommandSpec extends SpecFields {
  readonly stream?: never;
  readonly replaySafe?: boolean;
  readonly delegates?: boolean;
}

type NameCheck<S, N extends string = Extract<Field<S, "name", never>, string>> =
  Checked<N, IsActionName<N>, "an action name, <kebab> or <kebab>_<kebab>"> extends Invalid<
    infer Expected
  >
    ? { readonly name: Invalid<Expected> }
    : unknown;

export type Field<S, K extends PropertyKey, Default> = S extends unknown
  ? K extends keyof S
    ? Exclude<S[K], undefined> | (undefined extends S[K] ? Default : never)
    : Default
  : never;

type ReplayUnsafe<S> = S extends unknown
  ? "replaySafe" extends keyof S
    ? true extends Field<S, "delegates", false>
      ? true
      : false
    : false
  : never;

type ReplayCheck<S> =
  true extends ReplayUnsafe<S>
    ? { readonly replaySafe: Invalid<"no replaySafe on a command that may delegate"> }
    : unknown;

type InputCheck<S> = S extends { readonly input: Schema.Struct<infer Fields> }
  ? [keyof Fields] extends [never]
    ? { readonly input: Invalid<"an empty Struct accepts any value; leave input out"> }
    : unknown
  : unknown;

type AnySpec = QuerySpec | StreamSpec | CommandSpec;

export interface UnboundAction<K extends ActionKind = ActionKind, S extends AnySpec = AnySpec> {
  readonly kind: K;
  readonly spec: S;
}

export interface AnyAction {
  readonly name: ActionName;
  readonly plugin: PluginId;
  readonly kind: ActionKind;
  readonly description: string;
  readonly expose: Expose;
  readonly session: boolean;
  readonly input: JsonCodec;
  readonly output: JsonCodec;
  readonly timeout: Duration.Duration | undefined;
  readonly replaySafe: boolean;
  readonly delegates: boolean;
  readonly stream: boolean;
}

export type CallableAction = AnyAction & { readonly stream: false };

export interface ActionDef<
  Name extends string,
  K extends ActionKind,
  S extends AnySpec,
> extends AnyAction {
  readonly name: Name & ActionName;
  readonly kind: K;
  readonly session: Field<S, "session", false>;
  readonly input: Field<S, "input", typeof EmptyObject>;
  readonly output: S["output"];
  readonly timeout: Field<S, "timeout", undefined>;
  readonly delegates: Field<S, "delegates", false>;
  readonly stream: Field<S, "stream", false>;
}

export interface ActionSpec {
  readonly name: ActionName;
  readonly description: string;
  readonly input: JsonSchema.JsonSchema;
  readonly expose: "eager" | "deferred";
}

export type InputOf<D extends AnyAction> = D["input"]["Type"];
export type OutputOf<D extends AnyAction> = D["output"]["Type"];

interface CallHandler<D extends AnyAction> {
  readonly run: (
    input: InputOf<D>,
    call: Call<D["session"]>,
  ) => Effect.Effect<
    OutputOf<D>,
    ActionFailed,
    HandlerServices | (D["delegates"] extends true ? Delegate : never)
  >;
  readonly render?: (output: OutputOf<D>) => string;
  readonly timeout?: [D["timeout"]] extends [undefined]
    ? (input: InputOf<D>) => Duration.Duration
    : never;
}

type Items<D extends AnyAction> = Stream.Stream<OutputOf<D>, ActionFailed, HandlerServices>;

interface StreamHandler<D extends AnyAction> {
  readonly run: (input: InputOf<D>, call: Call<D["session"]>) => Items<D>;
  readonly render?: never;
  readonly timeout?: never;
}

export type Handler<D extends AnyAction> = [D["stream"]] extends [false]
  ? CallHandler<D>
  : [D["stream"]] extends [true]
    ? StreamHandler<D>
    : Invalid<"stream: true or no stream, the same in every member of the spec">;

export const Action = {
  query: <const S extends QuerySpec | StreamSpec>(
    spec: S & NameCheck<S> & InputCheck<S>,
  ): UnboundAction<"query", S> => ({
    kind: "query",
    spec,
  }),
  command: <const S extends CommandSpec>(
    spec: S & NameCheck<S> & ReplayCheck<S> & InputCheck<S>,
  ): UnboundAction<"command", S> => ({ kind: "command", spec }),
};
