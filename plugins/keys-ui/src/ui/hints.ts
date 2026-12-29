import * as Effect from "effect/Effect";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import * as Html from "effect/ui/html/Html";
import { KeyHint } from "../api.ts";
import { systemNow } from "../keys.ts";
import { keysOf } from "../view.ts";
import styles from "./keys.module.css";
import { knownKeys } from "./known.ts";

export class Hints extends Query.StreamService<Hints>()("pico/keys-ui/Hints", {
  success: Schema.Array(Schema.Struct({ command: Schema.String, key: Schema.String })),
}) {}

export const hints = Hints.toLayer(
  Effect.map(
    knownKeys,
    (known) => () =>
      known.pipe(Stream.map(({ known, chosen }) => keysOf(known, chosen, systemNow()))),
  ),
);

export const KeyHintView = Html.component({
  name: "KeyHint",
  props: KeyHint.props,
  model: Schema.Struct({}),
  message: Schema.Never,
  queries: { hints: { query: Hints, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const key = AsyncResult.getOrElse(h.queries.hints, () => []).find(
      ({ command }) => command === h.props.command,
    )?.key;
    return key === undefined ? h.span.attr("hidden", "") : h.kbd.class(styles.key).children(key);
  },
});
