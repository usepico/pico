import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import type { AnyAction, InputOf, OutputOf } from "./action.ts";
import type { ActionFailed, CallOptions, Outcome } from "./call.ts";
import type { Entry } from "./entry.ts";
import type { Hooks } from "./hooks.ts";
import { type InputId, type Seq, SessionId } from "./ids.ts";

export class SessionExists extends Schema.TaggedError<
  SessionExists,
  { readonly brand: unique symbol }
>()("SessionExists", {
  session: SessionId,
}) {}

export class ParentNotFound extends Schema.TaggedError<
  ParentNotFound,
  { readonly brand: unique symbol }
>()("ParentNotFound", {
  session: SessionId,
  parent: SessionId,
}) {}

export class SessionNotFound extends Schema.TaggedError<
  SessionNotFound,
  { readonly brand: unique symbol }
>()("SessionNotFound", {
  session: SessionId,
}) {}

interface SessionsShape {
  readonly create: (input: {
    readonly id: SessionId;
    readonly parent?: SessionId;
    readonly cwd: string;
  }) => Effect.Effect<void, SessionExists | ParentNotFound>;
  readonly send: (
    session: SessionId,
    input: { readonly id: InputId; readonly text: string },
  ) => Effect.Effect<Seq, SessionNotFound>;
  readonly interrupt: (session: SessionId) => Effect.Effect<void>;
  readonly delete: (session: SessionId) => Effect.Effect<void>;
  readonly exists: (session: SessionId) => Effect.Effect<boolean>;
  readonly cached: Effect.Effect<
    ReadonlyArray<{ readonly id: SessionId; readonly lastUsed: number }>
  >;
  readonly evict: (ids: ReadonlyArray<SessionId>) => Effect.Effect<void>;
}

export class Sessions extends EffectContext.Service<Sessions, SessionsShape>()(
  "@pico/plugin-api/Sessions",
) {
  static readonly create = (...args: Parameters<SessionsShape["create"]>) =>
    Sessions.use((sessions) => sessions.create(...args));
  static readonly send = (...args: Parameters<SessionsShape["send"]>) =>
    Sessions.use((sessions) => sessions.send(...args));
  static readonly interrupt = (...args: Parameters<SessionsShape["interrupt"]>) =>
    Sessions.use((sessions) => sessions.interrupt(...args));
  static readonly delete = (...args: Parameters<SessionsShape["delete"]>) =>
    Sessions.use((sessions) => sessions.delete(...args));
  static readonly exists = (...args: Parameters<SessionsShape["exists"]>) =>
    Sessions.use((sessions) => sessions.exists(...args));
  static readonly cached = () => Sessions.use((sessions) => sessions.cached);
  static readonly evict = (...args: Parameters<SessionsShape["evict"]>) =>
    Sessions.use((sessions) => sessions.evict(...args));
}

interface TranscriptShape {
  readonly read: (
    session: SessionId,
    options?: { readonly after?: Seq; readonly limit?: number },
  ) => Effect.Effect<ReadonlyArray<Entry>>;
  readonly follow: (
    after: Seq,
    handler: (entry: Entry) => Effect.Effect<void, never, HandlerServices>,
  ) => Effect.Effect<void, never, Scope.Scope>;
}

export class Transcript extends EffectContext.Service<Transcript, TranscriptShape>()(
  "@pico/plugin-api/Transcript",
) {
  static readonly read = (...args: Parameters<TranscriptShape["read"]>) =>
    Transcript.use((transcript) => transcript.read(...args));
  static readonly follow = (...args: Parameters<TranscriptShape["follow"]>) =>
    Transcript.use((transcript) => transcript.follow(...args));
}

type CallArgs<D extends AnyAction> = true extends D["session"]
  ? [options: CallOptions & { readonly session: SessionId }]
  : [options?: CallOptions & { readonly session?: SessionId }];

type CallAction<D extends AnyAction> = (
  input: InputOf<D>,
  ...options: CallArgs<D>
) => Effect.Effect<OutputOf<D>, ActionFailed>;

interface ActionsShape {
  readonly call: <D extends AnyAction>(
    action: D,
    input: InputOf<D>,
    ...options: CallArgs<D>
  ) => Effect.Effect<OutputOf<D>, ActionFailed>;
  readonly find: <D extends AnyAction>(action: D) => Effect.Effect<Option.Option<CallAction<D>>>;
}

export class Actions extends EffectContext.Service<Actions, ActionsShape>()(
  "@pico/plugin-api/Actions",
) {
  static override readonly call = <D extends AnyAction>(
    action: D,
    input: InputOf<D>,
    ...options: CallArgs<D>
  ) => Actions.use((actions) => actions.call(action, input, ...options));
  static readonly find = <D extends AnyAction>(action: D) =>
    Actions.use((actions) => actions.find(action));
}

interface DelegateShape {
  readonly call: (
    action: string,
    input: Schema.Json,
    options?: CallOptions,
  ) => Effect.Effect<{ readonly outcome: Outcome; readonly text: string }>;
}

export class Delegate extends EffectContext.Service<Delegate, DelegateShape>()(
  "@pico/plugin-api/Delegate",
) {
  static override readonly call = (...args: Parameters<DelegateShape["call"]>) =>
    Delegate.use((delegate) => delegate.call(...args));
}

interface KeysShape {
  readonly changed: (key: string) => Effect.Effect<void>;
}

export class Keys extends EffectContext.Service<Keys, KeysShape>()("@pico/plugin-api/Keys") {
  static readonly changed = (...args: Parameters<KeysShape["changed"]>) =>
    Keys.use((keys) => keys.changed(...args));
}

interface PluginDataShape {
  readonly dir: string;
}

export class PluginData extends EffectContext.Service<PluginData, PluginDataShape>()(
  "@pico/plugin-api/PluginData",
) {
  static readonly dir = PluginData.useSync((data) => data.dir);
}

export type HandlerServices = Sessions | Transcript | Actions | Keys | PluginData | Hooks;
