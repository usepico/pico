// A button whose click issues a Command that runs clicked, in a component with a Subscription that
// runs subscribed, and a button whose clicks add an element with a Mount, give the Mount new args, and
// remove the element. A test imports this file and also bundles it with a copy of effect of its own, as
// scripts/build-plugin.ts bundles a UI plugin.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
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

export const mountButton = ({
  added,
  changed,
  removed,
}: {
  readonly added: Effect.Effect<void>;
  readonly changed: Effect.Effect<void>;
  readonly removed: Effect.Effect<void>;
}) => {
  const Work = Mount.make("Work", { args: { clicks: Schema.Finite } }, (_node, _args, changes) =>
    added.pipe(
      Effect.andThen(Effect.addFinalizer(() => removed)),
      Effect.andThen(Stream.runForEach(Stream.drop(changes, 1), () => changed)),
      Effect.as(Component.noop),
    ),
  );
  return Html.component({
    name: "MountButton",
    model: Schema.Struct({ clicks: Schema.Finite }),
    message: Message,
  }).make({
    init: () => ({ clicks: 0 }),
    update: ($) => $.set({ clicks: $.model.clicks + 1 }),
    view: (h, { clicks }) =>
      h.div(
        h.button.on("click", Message.Clicked()),
        clicks === 1 || clicks === 2 ? h.span.onMount(Work({ clicks })) : null,
      ),
  });
};
