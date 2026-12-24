import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";
import * as UiSchema from "effect/ui/UiSchema";
import type { Entry, Seq, SessionId } from "@usepico/transcript/api";

// Why Entries.of ends.
export const EntriesFailed = UiSchema.TaggedEnum({
  Deleted: {},
  Failed: { message: Schema.String },
});
export type EntriesFailed = typeof EntriesFailed.Type;

// How Entries.load is going. Offline waits for pico/server and goes on once it is back.
export const EntriesLoading = UiSchema.TaggedEnum({
  Loading: {},
  Offline: {},
  Failed: { message: Schema.String },
});
export type EntriesLoading = typeof EntriesLoading.Type;

// The entries of sessions as this device holds them, which it keeps across restarts and brings up to
// date with pico/server for as long as anything reads the session.
export class Entries extends Context.Service<
  Entries,
  {
    readonly of: (session: SessionId) => Stream.Stream<ReadonlyArray<Entry>, EntriesFailed>;
    readonly latest: (session: SessionId, kind: string) => Stream.Stream<Entry | null>;
    readonly load: (
      session: SessionId,
      seqs: readonly [Seq, ...ReadonlyArray<Seq>],
    ) => Stream.Stream<EntriesLoading | null>;
  }
>()("pico/ui/Entries") {}
