// A button whose click issues a Command that runs clicked, in a component with a Subscription that
// runs subscribed. A test imports this file and also bundles it with a copy of effect of its own, as
// scripts/build-plugin.ts bundles a UI plugin.
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Subscription from "effect/ui/Subscription";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";

const Message = UiSchema.TaggedEnum({ Clicked: {} });

export const commandButton = ({
  clicked,
  subscribed,
}: {
  readonly clicked: Effect.Effect<void>;
  readonly subscribed: Effect.Effect<void>;
}) => {
  const Run = Command.make("Run", {}, () => clicked);
  return Html.component({
    name: "CommandButton",
    model: Schema.Struct({}),
    message: Message,
  }).make({
    init: () => ({}),
    update: ($) => $.run(Run.make({}).pipe(Command.asNoop)),
    subscriptions: () => [Subscription.make("subscribed", Stream.fromEffectDrain(subscribed))],
    view: (h) => h.button.on("click", Message.Clicked()),
  });
};
