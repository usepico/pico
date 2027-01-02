import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Component from "effect/ui/Component";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Mount from "effect/ui/Mount";
import { WatchShown } from "@usepico/ui/client";
import { ContentHash } from "../schemas.ts";
import { Content, ContentEvent } from "../viewer-kit.ts";
import styles from "./files.module.css";
import { readCases, reading } from "./kept/reading.ts";
import { Link, queries } from "./queries.ts";

const Message = UiSchema.TaggedEnum({
  ...readCases,
  Slow: {},
  Linked: { connected: Schema.Boolean },
  Shown: { shown: Schema.Boolean },
});

// What the reads have told about the content on screen.
const Model = Schema.Struct({
  // The bytes the view was given last, which is what pico is asked to confirm and to add to.
  screen: Schema.NullOr(Schema.Struct({ hash: ContentHash, data: Schema.Uint8Array })),
  confirmed: Schema.Boolean,
  slow: Schema.Boolean,
  problem: Schema.NullOr(Schema.Struct({ offline: Schema.Boolean, message: Schema.String })),
  gone: Schema.Boolean,
  again: Schema.Int,
  shown: Schema.Boolean,
});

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
      Reading: ($) =>
        $.evolve({ confirmed: () => false, slow: () => false, problem: () => null }).emit(
          ContentEvent.Reading(),
        ),
      Got: ($, { data, hash, kept }) =>
        $.evolve({
          screen: () => ({ hash, data }),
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
        () => reading(props.file.path, props.reading, model.screen),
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
