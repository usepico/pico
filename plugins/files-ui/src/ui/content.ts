import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Mount from "effect/ui/Mount";
import { Copies, Daemon, WatchShown } from "@usepico/ui/client";
import { FilesUiApi } from "../actions.ts";
import { ContentHash, readLimit, textLimit } from "../schemas.ts";
import { Content, ContentEvent } from "../viewer-kit.ts";
import { hashOf, sha256 } from "./hash.ts";
import styles from "./files.module.css";
import { Link, queries } from "./queries.ts";

const Message = UiSchema.TaggedEnum({
  Reading: {},
  Got: { data: Schema.Uint8Array, hash: ContentHash, kept: Schema.Boolean },
  Checked: {},
  Slow: {},
  Offline: {},
  Failed: { message: Schema.String },
  Linked: { connected: Schema.Boolean },
  Shown: { shown: Schema.Boolean },
});

// What the reads have told about the content on screen.
const Model = Schema.Struct({
  // The hash of the bytes the view was given last, which is what pico is asked to confirm.
  screen: Schema.NullOr(ContentHash),
  confirmed: Schema.Boolean,
  slow: Schema.Boolean,
  problem: Schema.NullOr(Schema.Struct({ offline: Schema.Boolean, message: Schema.String })),
  gone: Schema.Boolean,
  again: Schema.Int,
  shown: Schema.Boolean,
});

const limits = { text: textLimit, bytes: readLimit } as const;

// A copy is written after the view has had time to draw the bytes, which a 20 MiB write would compete with.
const shownFirst = "250 millis";

// Pico's answer is the one that counts: a copy kept on this device is shown first, but only while nothing
// of this file is on screen, as what is on screen is what pico is asked about.
const reading = ({ file, reading: part }: typeof Content.props.Type, screen: ContentHash | null) =>
  Stream.callback<typeof Message.Type, never, Daemon | Copies>((queue) =>
    Effect.gen(function* () {
      const daemon = yield* Daemon;
      const copies = yield* Copies;
      const began = yield* copies.begin;
      yield* Queue.offer(queue, Message.Reading());
      let known = screen ?? undefined;
      if (screen === null) {
        const kept = yield* copies.get(file.path, part);
        const hash = kept === null ? undefined : hashOf(kept.meta);
        if (kept !== null && hash !== undefined && (yield* sha256(kept.data)) === hash) {
          known = hash;
          yield* Queue.offer(queue, Message.Got({ data: kept.data, hash, kept: true }));
        }
      }
      const answer = yield* daemon
        .call(FilesUiApi.actions.read, {
          path: file.path,
          length: limits[part],
          ...(known === undefined ? {} : { known }),
        })
        .pipe(
          Effect.tapError((failed) =>
            Queue.offer(
              queue,
              failed._tag === "Offline"
                ? Message.Offline()
                : Message.Failed({ message: failed.message }),
            ),
          ),
          Effect.retry({
            while: ({ _tag }) => _tag === "Offline",
            schedule: Schedule.spaced("1 second"),
          }),
        );
      if (answer.data === undefined) return yield* Queue.offer(queue, Message.Checked());
      yield* Effect.forkDetach(
        Effect.sleep(shownFirst).pipe(
          Effect.andThen(
            copies.put(file.path, part, { meta: answer.hash, data: answer.data, began }),
          ),
        ),
      );
      yield* Queue.offer(queue, Message.Got({ data: answer.data, hash: answer.hash, kept: false }));
    }).pipe(Effect.ignore),
  );

// The one line below a view that says its content is not known to be the file's current content.
const unconfirmedLine = ({
  confirmed,
  slow,
  problem,
}: Pick<typeof Model.Type, "confirmed" | "slow" | "problem">) =>
  problem !== null
    ? problem.offline
      ? "pico is not connected. This is the copy kept on this device and may not be the latest."
      : `This copy could not be checked: ${problem.message}. It may not be the latest.`
    : !confirmed && slow
      ? "Checking for a newer version…"
      : null;

export const ContentView = Html.component({
  name: "FileContent",
  props: Content.props,
  model: Model,
  message: Message,
  events: ContentEvent,
  queries: {
    link: {
      query: Link,
      args: ({ model }) => (model.shown ? {} : undefined),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: ({ connected }) => Message.Linked({ connected }),
        }),
    },
  },
})
  .make({
    init: () => ({
      screen: null,
      confirmed: false,
      slow: false,
      problem: null,
      gone: false,
      again: 0,
      shown: true,
    }),
    update: {
      // A failure is cleared when a check starts, but "not connected" stays until pico has answered.
      Reading: ($) =>
        $.evolve({
          confirmed: () => false,
          slow: () => false,
          problem: (problem) => (problem?.offline === true ? problem : null),
        }).emit(ContentEvent.Reading()),
      Got: ($, { data, hash, kept }) =>
        $.evolve({
          screen: () => hash,
          confirmed: () => !kept,
          problem: () => null,
        }).emit(ContentEvent.Got({ file: $.props.file, data, hash })),
      Checked: ($) => $.evolve({ confirmed: () => true, problem: () => null }),
      Slow: ($) => $.evolve({ slow: () => true }),
      Offline: ($) =>
        $.evolve({ problem: () => ({ offline: true, message: "" }) }).emit(ContentEvent.Offline()),
      Failed: ($, { message }) =>
        $.evolve({ problem: () => ({ offline: false, message }) }).emit(
          ContentEvent.Failed({ message }),
        ),
      Shown: ($, { shown }) => $.evolve({ shown: () => shown }),
      Linked: ($, { connected }) =>
        connected
          ? $.model.gone
            ? $.evolve({ gone: () => false, again: (again) => again + 1 })
            : $.model
          : $.evolve({
              gone: () => true,
              problem: () => ({ offline: true, message: "" }),
            }).emit(ContentEvent.Offline()),
    },
    subscriptions: ({ props, model }) => [
      Subscription.make(
        "content",
        [props.file.path, props.file.version, props.reading, model.again],
        () => reading(props, model.screen),
      ),
      Subscription.make(
        "slow",
        [props.file.path, props.file.version, props.reading, model.again],
        () => Stream.map(Stream.fromEffect(Effect.sleep("1 second")), () => Message.Slow()),
      ),
    ],
    view: (h, model) => {
      const line = model.screen === null ? null : (unconfirmedLine(model) ?? h.props.note ?? null);
      const shown = WatchShown().pipe(Mount.map((shown) => Message.Shown({ shown })));
      return line === null
        ? h.span.onMount(shown)
        : h.p
            .class(h.props.over === true ? `${styles.foot} ${styles.over}` : styles.foot)
            .attr("role", "status")
            .onMount(shown)
            .children(line);
    },
  })
  .pipe(Component.provide(queries));
