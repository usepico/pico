import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type { Entry } from "./entry.ts";
import type { HandlerServices } from "./handler-services.ts";
import type { Seq, SessionId } from "./ids.ts";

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
