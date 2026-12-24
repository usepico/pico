import * as Arr from "effect/Array";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as UiSchema from "effect/ui/UiSchema";
import type { Entry, Seq, SessionId } from "@usepico/transcript/api";
import { Daemon, type DaemonFailed } from "@usepico/ui/client";
import { ConversationUiApi } from "../api.ts";
import { isOutlined } from "../outline.ts";
import { withDetails, withEntries } from "../rows.ts";

// How the request for content the outline left out is going. It has no case for its end: load then
// answers null, and the entries hold the content.
export const Request = UiSchema.TaggedEnum({
  Loading: {},
  Offline: {},
  Failed: { message: Schema.String },
});
export type Request = typeof Request.Type;

interface Held {
  readonly session: SessionId;
  readonly entries: ReadonlyArray<Entry>;
  // How many items the outline has delivered. It delivers one each time pico/server is back.
  readonly items: number;
}

const missingIn = ({ entries }: Held, seqs: ReadonlyArray<Seq>) =>
  entries.filter((entry) => seqs.includes(entry.seq) && isOutlined(entry)).map(({ seq }) => seq);

// The entries of each conversation the window shows, by seq: as the outline delivers them, and in full
// once load has fetched them.
export class HeldEntries extends Context.Service<
  HeldEntries,
  {
    readonly of: (session: SessionId) => Stream.Stream<ReadonlyArray<Entry>, DaemonFailed>;
    readonly load: (seqs: ReadonlyArray<Seq>) => Stream.Stream<Request | null>;
  }
>()("pico/conversation-ui/HeldEntries") {
  static readonly layer = Layer.effect(
    HeldEntries,
    Daemon.useSync((daemon) => {
      const shown = new Set<SubscriptionRef.SubscriptionRef<Held>>();

      const open = (session: SessionId) =>
        Effect.acquireRelease(
          Effect.tap(SubscriptionRef.make<Held>({ session, entries: [], items: 0 }), (held) =>
            Effect.sync(() => shown.add(held)),
          ),
          (held) => Effect.sync(() => shown.delete(held)),
        );

      const fill = (
        held: SubscriptionRef.SubscriptionRef<Held>,
        seqs: ReadonlyArray<Seq>,
      ): Stream.Stream<Request> =>
        Stream.unwrap(
          Effect.gen(function* () {
            const before = yield* SubscriptionRef.get(held);
            const missing = missingIn(before, seqs);
            if (!Arr.isReadonlyArrayNonEmpty(missing)) return Stream.empty;
            const reconnected = SubscriptionRef.changes(held).pipe(
              Stream.filter((now) => now.items > before.items),
              Stream.take(1),
            );
            const answered = daemon.call(ConversationUiApi.actions.details, {
              session: before.session,
              seqs: missing,
            });
            const after = Effect.match(answered, {
              onSuccess: (details) =>
                details.length < missing.length
                  ? Stream.succeed(
                      Request.Failed({ message: "the session no longer holds these entries" }),
                    )
                  : Stream.fromEffectDrain(
                      SubscriptionRef.update(held, (now) => ({
                        ...now,
                        entries: withDetails(now.entries, details),
                      })),
                    ),
              onFailure: (failed) =>
                failed._tag === "Failed"
                  ? Stream.succeed(Request.Failed({ message: failed.message }))
                  : Stream.concat(
                      Stream.succeed(Request.Offline()),
                      Stream.flatMap(reconnected, () => fill(held, seqs)),
                    ),
            });
            return Stream.concat(Stream.succeed(Request.Loading()), Stream.unwrap(after));
          }),
        );

      // Two batches can share an entry, so the content of one may come with the other's request. That
      // ends this one, also while it waits for pico/server or after it failed.
      const filled = (held: SubscriptionRef.SubscriptionRef<Held>, seqs: ReadonlyArray<Seq>) =>
        Stream.concat(fill(held, seqs), Stream.never).pipe(
          Stream.interruptWhen(
            SubscriptionRef.changes(held).pipe(
              Stream.filter((now) => missingIn(now, seqs).length === 0),
              Stream.runHead,
            ),
          ),
          Stream.concat(Stream.succeed(null)),
        );

      return HeldEntries.of({
        of: (session) =>
          Stream.unwrap(
            Effect.map(open(session), (held) =>
              Stream.merge(
                daemon.subscribe(ConversationUiApi.actions.outline, { session }).pipe(
                  Stream.mapEffect((entries) =>
                    SubscriptionRef.update(held, (now) => ({
                      ...now,
                      entries: withEntries(now.entries, entries),
                      items: now.items + 1,
                    })),
                  ),
                  Stream.drain,
                ),
                SubscriptionRef.changes(held).pipe(
                  Stream.filter(({ items }) => items > 0),
                  Stream.map(({ entries }) => entries),
                  Stream.changesWith((before, now) => before === now),
                ),
              ),
            ),
          ),
        load: (seqs) =>
          Stream.unwrap(
            Effect.gen(function* () {
              for (const held of shown) {
                const { entries } = yield* SubscriptionRef.get(held);
                if (entries.some(({ seq }) => seqs.includes(seq))) return filled(held, seqs);
              }
              return Stream.empty;
            }),
          ),
      });
    }),
  );
}
