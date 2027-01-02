import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as UiSchema from "effect/ui/UiSchema";
import { Copies, Daemon } from "@usepico/ui/client";
import { FilesUiApi } from "../../actions.ts";
import { ContentHash, readLimit, textLimit } from "../../schemas.ts";
import { hashOf, sha256 } from "./hash.ts";

export const Reading = Schema.Literals(["text", "bytes", "tail"]);
export type Reading = typeof Reading.Type;

export const readCases = {
  Reading: {},
  Got: {
    data: Schema.Uint8Array,
    hash: ContentHash,
    kept: Schema.Boolean,
    // Where data starts in the file, and whether it continues the bytes the reading held before.
    offset: Schema.Int,
    joined: Schema.Boolean,
    reading: Reading,
  },
  Checked: {},
  Offline: {},
  Failed: { message: Schema.String },
};

const ReadMessage = UiSchema.TaggedEnum(readCases);

export interface Window {
  readonly offset: number;
  readonly length: number;
}

const whole = { text: { offset: 0, length: textLimit }, bytes: { offset: 0, length: readLimit } };

// A copy is written after the view has had time to draw the bytes, which a 20 MiB write would compete with.
const shownFirst = "250 millis";

// The copy of the end of a file is rewritten at most this often, as it is a few MiB that change with each line.
const keptEvery = 10_000;

// The bytes a view was last given, with their hash and where they start in the file.
export interface Screen {
  readonly hash: ContentHash;
  readonly data: Uint8Array;
  readonly offset: number;
  readonly reading: Reading;
}

const joined = (held: Screen, added: Uint8Array) => {
  const data = new Uint8Array(held.data.length + added.length);
  data.set(held.data);
  data.set(added, held.data.length);
  return data;
};

const metaOf = (hash: ContentHash, offset: number) => (offset === 0 ? hash : `${hash}@${offset}`);

const keptOf = (meta: string) => {
  const [hash, at] = meta.split("@");
  const offset = at === undefined ? 0 : Number(at);
  const checked = hashOf(hash ?? "");
  return checked === undefined || !Number.isSafeInteger(offset) || offset < 0
    ? undefined
    : { hash: checked, offset };
};

// What the screen holds of the part that starts at offset, or nothing when it holds none of it.
const baseOf = (screen: Screen | undefined, reading: Reading, offset: number) =>
  Effect.gen(function* () {
    if (screen === undefined || screen.reading !== reading) return undefined;
    if (screen.offset === offset) return screen;
    const skip = offset - screen.offset;
    if (skip < 0 || skip >= screen.data.length) return undefined;
    const data = screen.data.subarray(skip);
    return { ...screen, data, offset, hash: ContentHash.make(yield* sha256(data)) };
  });

interface Keeping {
  pending: Effect.Effect<void> | null;
  at: number;
}

const keeping = new WeakMap<object, Map<string, Keeping>>();

// Runs the write now, or when keptEvery has passed since the last one, with the latest write that came
// meanwhile.
const keepLater = (copies: object, key: string, write: Effect.Effect<void>): Effect.Effect<void> =>
  Effect.gen(function* () {
    const all = keeping.get(copies) ?? new Map<string, Keeping>();
    keeping.set(copies, all);
    const state: Keeping = all.get(key) ?? { pending: null, at: Number.NEGATIVE_INFINITY };
    all.set(key, state);
    const now = yield* Clock.currentTimeMillis;
    if (now - state.at >= keptEvery) {
      state.at = now;
      yield* write;
      return;
    }
    const waiting = state.pending !== null;
    state.pending = write;
    if (waiting) return;
    yield* Effect.forkDetach(
      Effect.sleep(`${state.at + keptEvery - now} millis`).pipe(
        Effect.andThen(
          Effect.gen(function* () {
            const last = state.pending;
            state.pending = null;
            state.at = yield* Clock.currentTimeMillis;
            if (last !== null) yield* last;
          }),
        ),
      ),
    );
  });

// Pico's answer is the one that counts: a copy kept on this device is shown first, but only while nothing
// of this reading is on screen, as what is on screen is what pico is asked about. Pico sends only what was added
// to the bytes held, and a join that does not hash to pico's hash is discarded and read again in full.
export const reading = (
  path: string,
  part: Reading,
  screen: Screen | null,
  window?: Window,
) =>
  Stream.callback<typeof ReadMessage.Type, never, Daemon | Copies>((queue) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const copies = yield* Copies;
      const began = yield* copies.begin;
      const { offset, length } = window ?? whole[part === "tail" ? "text" : part];
      yield* Queue.offer(queue, ReadMessage.Reading());
      let held = screen ?? undefined;
      if (held === undefined || held.reading !== part) {
        held = undefined;
        const kept = yield* copies.get(path, part);
        const meta = kept === null ? undefined : keptOf(kept.meta);
        if (kept !== null && meta !== undefined && (yield* sha256(kept.data)) === meta.hash) {
          held = { hash: meta.hash, data: kept.data, offset: meta.offset, reading: part };
          yield* Queue.offer(
            queue,
            ReadMessage.Got({
              data: kept.data,
              hash: meta.hash,
              kept: true,
              offset: meta.offset,
              joined: false,
              reading: part,
            }),
          );
        }
      }
      const ask = (base: Screen | undefined) =>
        daemon
          .call(FilesUiApi.actions.read, {
            path,
            length,
            ...(offset === 0 ? {} : { offset }),
            ...(base === undefined ? {} : { known: { hash: base.hash, length: base.data.length } }),
          })
          .pipe(
            Effect.tapError((failed) =>
              Queue.offer(
                queue,
                failed._tag === "Offline"
                  ? ReadMessage.Offline()
                  : ReadMessage.Failed({ message: failed.message }),
              ),
            ),
            Effect.retry({
              while: ({ _tag }) => _tag === "Offline",
              schedule: Schedule.spaced("1 second"),
            }),
          );
      let base = yield* baseOf(held, part, offset);
      let shown: (Screen & { readonly continues: boolean }) | undefined;
      while (shown === undefined) {
        const answer = yield* ask(base);
        if (!("data" in answer)) return yield* Queue.offer(queue, ReadMessage.Checked());
        if (answer.from === offset) {
          shown = { hash: answer.hash, data: answer.data, offset, reading: part, continues: false };
        } else {
          const data =
            base !== undefined && answer.from === offset + base.data.length
              ? joined(base, answer.data)
              : undefined;
          if (data !== undefined && (yield* sha256(data)) === answer.hash)
            shown = { hash: answer.hash, data, offset, reading: part, continues: true };
          else base = undefined;
        }
      }
      const { hash, data, continues } = shown;
      const write = Effect.sleep(shownFirst).pipe(
        Effect.andThen(copies.put(path, part, { meta: metaOf(hash, offset), data, began })),
      );
      yield* Effect.forkDetach(part === "tail" ? keepLater(copies, path, write) : write);
      yield* Queue.offer(
        queue,
        ReadMessage.Got({ data, hash, kept: false, offset, joined: continues, reading: part }),
      );
    }).pipe(Effect.ignore),
  );

export const Counting = Schema.Struct({
  offset: Schema.Int,
  hash: ContentHash,
  length: Schema.Int,
  // An earlier place whose count the reader has, which pico counts on from.
  since: Schema.NullOr(
    Schema.Struct({
      offset: Schema.Int,
      hash: ContentHash,
      length: Schema.Int,
      breaks: Schema.Int,
    }),
  ),
  // A later number asks again for the same bytes, as a file that was edited in place needs.
  again: Schema.Int,
});
export type Counting = typeof Counting.Type;

// The line breaks before some bytes of a file, asked of pico once and again while pico is away. Nothing
// comes when those bytes are not in the file any more.
export const counting = (path: string, { offset, hash, length, since }: Counting) =>
  Stream.fromEffect(
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const answer = yield* daemon
        .call(FilesUiApi.actions.count, {
          path,
          before: offset,
          part: { hash, length },
          ...(since === null
            ? {}
            : { since: { offset: since.offset, hash: since.hash, length: since.length } }),
        })
        .pipe(
          Effect.retry({
            while: ({ _tag }) => _tag === "Offline",
            schedule: Schedule.spaced("1 second"),
          }),
        );
      return "changed" in answer ? [] : [{ offset, hash, ...answer }];
    }).pipe(Effect.orElseSucceed(() => [])),
  ).pipe(Stream.flattenIterable);
