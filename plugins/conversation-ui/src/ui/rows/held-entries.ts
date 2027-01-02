import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { Entry, Seq, SessionId } from "@usepico/transcript/api";
import {
  Entries,
  type EntriesFailed,
  type EntriesLoading,
  type Line,
  Lines,
} from "@usepico/ui/client";
import { isOutlined } from "../../outline.ts";

interface Shown {
  readonly session: SessionId;
  readonly entries: SubscriptionRef.SubscriptionRef<ReadonlyArray<Entry>>;
}

const missingIn = (entries: ReadonlyArray<Entry>, seqs: ReadonlyArray<Seq>) =>
  entries.filter((entry) => seqs.includes(entry.seq) && isOutlined(entry)).map(({ seq }) => seq);

// The line of each conversation the window shows. A row names its entries but not its session, so
// load finds the session among them.
export class HeldEntries extends Context.Service<
  HeldEntries,
  {
    readonly of: (session: SessionId) => Stream.Stream<Line, EntriesFailed>;
    readonly load: (seqs: ReadonlyArray<Seq>) => Stream.Stream<EntriesLoading | null>;
  }
>()("pico/conversation-ui/HeldEntries") {
  static readonly layer = Layer.effect(
    HeldEntries,
    Effect.gen(function* () {
      const entries = yield* Entries;
      const lines = yield* Lines;
      const conversations = new Set<Shown>();

      const show = (session: SessionId) =>
        Effect.acquireRelease(
          Effect.map(SubscriptionRef.make<ReadonlyArray<Entry>>([]), (held) => {
            const shown = { session, entries: held };
            conversations.add(shown);
            return shown;
          }),
          (shown) => Effect.sync(() => conversations.delete(shown)),
        );

      // Two batches can share an entry, so the content of one may come with the other's request. That
      // ends this one, also while it waits for pico/server or after it failed.
      const filled = (shown: Shown, seqs: ReadonlyArray<Seq>) =>
        Stream.unwrap(
          Effect.map(SubscriptionRef.get(shown.entries), (held) => {
            const missing = missingIn(held, seqs);
            return Arr.isReadonlyArrayNonEmpty(missing)
              ? Stream.filter(entries.load(shown.session, missing), Predicate.isNotNull)
              : Stream.empty;
          }),
        ).pipe(
          Stream.concat(Stream.never),
          Stream.interruptWhen(
            SubscriptionRef.changes(shown.entries).pipe(
              Stream.filter((now) => missingIn(now, seqs).length === 0),
              Stream.runHead,
            ),
          ),
          Stream.concat(Stream.succeed(null)),
        );

      return HeldEntries.of({
        of: (session) =>
          Stream.unwrap(
            Effect.map(show(session), (shown) =>
              Stream.tap(lines.of(session), (line) =>
                SubscriptionRef.set(shown.entries, line.entries),
              ),
            ),
          ),
        load: (seqs) =>
          Stream.unwrap(
            Effect.gen(function* () {
              for (const shown of conversations) {
                const held = yield* SubscriptionRef.get(shown.entries);
                if (held.some(({ seq }) => seqs.includes(seq))) return filled(shown, seqs);
              }
              return Stream.empty;
            }),
          ),
      });
    }),
  );
}
