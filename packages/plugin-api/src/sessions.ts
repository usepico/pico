import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { InputId, type Seq, SessionId } from "./ids.ts";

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

export class InputConflict extends Schema.TaggedError<
  InputConflict,
  { readonly brand: unique symbol }
>()("InputConflict", {
  session: SessionId,
  input: InputId,
}) {}

export class NotDescendant extends Schema.TaggedError<
  NotDescendant,
  { readonly brand: unique symbol }
>()("NotDescendant", {
  session: SessionId,
  caller: SessionId,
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
  ) => Effect.Effect<Seq, SessionNotFound | InputConflict>;
  readonly interrupt: (
    session: SessionId,
    options?: { readonly children?: boolean },
  ) => Effect.Effect<void, NotDescendant>;
  readonly delete: (session: SessionId) => Effect.Effect<void, NotDescendant>;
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
