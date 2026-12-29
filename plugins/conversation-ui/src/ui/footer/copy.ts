import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { FooterView, footerTypes } from "../../api.ts";
import { icon } from "../icons.ts";
import styles from "./footer.module.css";

// The browser's own, which the types this package is checked with leave out.
declare const navigator: {
  readonly clipboard: { readonly writeText: (text: string) => Promise<void> };
};

export class CopyText extends Command.Service<CopyText>()("pico/conversation-ui/CopyText", {
  args: { text: Schema.String },
  success: Schema.Void,
  error: Schema.String,
}) {}

const copyText = CopyText.toLayer(({ text }) =>
  Effect.tryPromise({
    try: () => navigator.clipboard.writeText(text),
    catch: (error) => (error instanceof Error ? error.message : String(error)),
  }),
);

const confirmedFor = "1500 millis";

const Message = UiSchema.TaggedEnum({
  Pressed: {},
  Copied: {},
  Refused: { reason: Schema.String },
  Settled: {},
});

const Outcome = Schema.Union([
  Schema.Struct({ _tag: Schema.Literals(["Idle", "Copied"]) }),
  Schema.Struct({ _tag: Schema.Literal("Refused"), reason: Schema.String }),
]);

const View = FooterView(footerTypes.copy);

export const CopyView = Html.component({
  name: "FooterCopy",
  props: View.props,
  model: Schema.Struct({ outcome: Outcome, presses: Schema.Int }),
  message: Message,
}).make({
  init: () => ({ outcome: { _tag: "Idle" }, presses: 0 }),
  update: {
    Pressed: ($) =>
      $.evolve({ presses: (presses) => presses + 1 }).run(
        CopyText.make({ text: $.props.text }).pipe(
          Command.match({
            onSuccess: () => Message.Copied(),
            onFailure: (reason) => Message.Refused({ reason }),
          }),
        ),
      ),
    Copied: ($) => $.evolve({ outcome: { _tag: "Copied" } }),
    Refused: ($, { reason }) => $.evolve({ outcome: { _tag: "Refused", reason } }),
    Settled: ($) => $.evolve({ outcome: { _tag: "Idle" } }),
  },
  subscriptions: ({ model: { outcome, presses } }) => [
    outcome._tag === "Copied" &&
      Subscription.make("confirmed", presses, () =>
        Stream.fromEffect(Effect.sleep(confirmedFor).pipe(Effect.as(Message.Settled()))),
      ),
  ],
  view: (h, { outcome }) =>
    h.span.class(styles.item).children(
      h.button
        .class(styles.button)
        .attrs({ type: "button", "aria-label": "Copy" })
        .on("click", Message.Pressed())
        .children(icon(h, outcome._tag === "Copied" ? "check" : "copy", styles.icon)),
      h.span
        .class(styles.hidden)
        .attr("role", "status")
        .children(outcome._tag === "Copied" ? "Copied" : ""),
      outcome._tag === "Refused" &&
        h.span
          .class(styles.alert)
          .attr("role", "alert")
          .children(`The text was not copied: ${outcome.reason}`),
    ),
});

export const copyView = View.toLayer(CopyView).pipe(Layer.provide(copyText));
