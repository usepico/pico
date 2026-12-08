import * as EffectContext from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { Entry } from "./entry.ts";
import type { Seq, SessionId } from "./ids.ts";

interface TranscriptShape {
  readonly read: (
    session: SessionId,
    options?: {
      readonly order: "asc" | "desc";
      readonly after?: Seq;
      readonly before?: Seq;
      readonly limit?: number;
    },
  ) => Effect.Effect<ReadonlyArray<Entry>>;
  readonly tail: (after: Seq, options?: { readonly session?: SessionId }) => Stream.Stream<Entry>;
}

export class Transcript extends EffectContext.Service<Transcript, TranscriptShape>()(
  "@pico/plugin-api/Transcript",
) {
  static readonly read = (...args: Parameters<TranscriptShape["read"]>) =>
    Transcript.use((transcript) => transcript.read(...args));
  static readonly tail = (...args: Parameters<TranscriptShape["tail"]>) =>
    Stream.unwrap(Transcript.useSync((transcript) => transcript.tail(...args)));
}
