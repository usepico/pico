import type * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import type { ActionFailed, Call } from "./call.ts";
import type { EmptyObject } from "./empty-object.ts";
import type { HandlerServices } from "./handler-services.ts";
import type { ActionName, PluginId } from "./ids.ts";
import type { Checked, Invalid, IsActionName } from "./names.ts";

export type ActionKind = "query" | "command";
type JsonCodec = Schema.Codec<unknown, Schema.Json>;

interface SpecFields {
  readonly description: string;
  readonly name?: string;
  readonly timeout?: Duration.Duration;
  readonly input?: JsonCodec;
  readonly output: JsonCodec;
}

interface QuerySpec extends SpecFields {
  readonly stream?: false;
}

interface StreamSpec extends Omit<SpecFields, "timeout"> {
  readonly stream: true;
  readonly timeout?: never;
}

interface CommandSpec extends SpecFields {
  readonly stream?: never;
}

type SpecKey = keyof SpecFields | "stream";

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

type InputCheck<S> = S extends { readonly input: Schema.Struct<infer Fields> }
  ? [keyof Fields] extends [never]
    ? { readonly input: Invalid<"an empty Struct accepts any value; leave input out"> }
    : unknown
  : unknown;

type MemberKeys<T> = T extends unknown ? keyof T : never;

type FieldCheck<S> = {
  readonly [K in Exclude<MemberKeys<S>, SpecKey>]?: Invalid<"not a field of an action spec">;
};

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
  readonly input: JsonCodec;
  readonly output: JsonCodec;
  readonly timeout: Duration.Duration | undefined;
  readonly stream: boolean;
}

export type CallableAction = AnyAction & { readonly stream: false };
export type StreamAction = AnyAction & { readonly stream: true };

export interface ActionDef<
  Name extends string,
  Plugin extends string,
  K extends ActionKind,
  S extends AnySpec,
> extends AnyAction {
  readonly name: Name & ActionName;
  readonly plugin: Plugin & PluginId;
  readonly kind: K;
  readonly input: Field<S, "input", typeof EmptyObject>;
  readonly output: S["output"];
  readonly timeout: Field<S, "timeout", undefined>;
  readonly stream: Field<S, "stream", false>;
}

export type InputOf<D extends AnyAction> = D["input"]["Type"];
export type OutputOf<D extends AnyAction> = D["output"]["Type"];

interface CallHandler<D extends AnyAction, R> {
  readonly run: (
    input: InputOf<D>,
    call: Call,
  ) => Effect.Effect<OutputOf<D>, ActionFailed, HandlerServices | R>;
  readonly render?: (output: OutputOf<D>) => string;
  readonly timeout?: [D["timeout"]] extends [undefined]
    ? (input: InputOf<D>) => Duration.Duration
    : never;
}

interface StreamHandler<D extends AnyAction, R> {
  readonly run: (
    input: InputOf<D>,
    call: Call,
  ) => Stream.Stream<OutputOf<D>, ActionFailed, HandlerServices | R>;
  readonly render?: never;
  readonly timeout?: never;
}

export type Handler<D extends AnyAction, R> = [D["stream"]] extends [false]
  ? CallHandler<D, R>
  : [D["stream"]] extends [true]
    ? StreamHandler<D, R>
    : Invalid<"stream: true or no stream, the same in every member of the spec">;

export const Action = {
  query: <const S extends QuerySpec | StreamSpec>(
    spec: S & NameCheck<S> & InputCheck<S> & FieldCheck<S>,
  ): UnboundAction<"query", S> => ({
    kind: "query",
    spec,
  }),
  command: <const S extends CommandSpec>(
    spec: S & NameCheck<S> & InputCheck<S> & FieldCheck<S>,
  ): UnboundAction<"command", S> => ({ kind: "command", spec }),
};
