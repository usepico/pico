import * as Cause from "effect/Cause";
import * as Layer from "effect/Layer";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";

const props = Schema.Struct({ turn: Schema.Int });
const still = { model: Schema.Struct({}), message: Schema.Never };

class NoInit extends Feature.Service<NoInit>()("acme/fallback-ui/no-init", { props }) {}
class NoView extends Feature.Service<NoView>()("acme/fallback-ui/no-view", { props }) {}

const noInit = Html.component({ name: "NoInit", props, ...still }).make({
  init: () => {
    throw new Error("no init");
  },
  update: ($) => $.model,
  view: (h) => h.p("never shown"),
});

const noView = Html.component({ name: "NoView", props, ...still }).make({
  init: () => ({}),
  update: ($) => $.model,
  view: () => {
    throw new Error("no view");
  },
});

const Pressed = UiSchema.TaggedEnum({ Pressed: {} });

// Its part sets the click handler in a forward hook, as effect's own Dialog trigger does.
const Press = Html.component({
  name: "Press",
  model: Schema.Struct({}),
  message: Pressed,
  events: Pressed,
}).make({
  init: () => ({}),
  update: ($, message) => $.set($.model).emit(message),
  parts: (p) => ({
    trigger: p.part("button", (b) => b.forward((button) => button.on("click", Pressed.Pressed()))),
  }),
});

const PageMessage = UiSchema.TaggedEnum({ ClickedNext: {}, ClickedPress: {}, HeardPress: {} });

const why = (result: AsyncResult.AsyncResult<never, unknown>) =>
  result._tag === "Failure" ? String(Cause.squash(result.cause)).split(": ").at(-1) : result._tag;

// Every fallback here returns an element, which says why it shows and the turn it was drawn in.
const said =
  <M>(h: Html.H<M>, name: string, turn: number) =>
  (result: AsyncResult.AsyncResult<never, unknown>) =>
    h.p(`${name}: ${why(result)}, turn ${turn}`);

class Failing extends Feature.Service<Failing>()("acme/fallback-ui/failing", {
  props: Schema.Struct({}),
}) {}

const failing = Html.component({
  name: "Failing",
  props: Failing.props,
  model: Schema.Struct({ turn: Schema.Int, clicked: Schema.Int, heard: Schema.Int }),
  message: PageMessage,
}).make({
  init: () => ({ turn: 0, clicked: 0, heard: 0 }),
  update: {
    ClickedNext: ($) => $.evolve({ turn: (turn) => turn + 1 }),
    ClickedPress: ($) => $.evolve({ clicked: (clicked) => clicked + 1 }),
    HeardPress: ($) => $.evolve({ heard: (heard) => heard + 1 }),
  },
  view: (h, { turn, clicked, heard }) =>
    h.section.children(
      h.button.on("click", PageMessage.ClickedNext()).children("Next"),
      NoInit.render(h, { key: "a", props: { turn }, fallback: said(h, "no init", turn) }),
      NoView.render(h, { key: "a", props: { turn }, fallback: said(h, "no view", turn) }),
      Press(h, {
        onEmit: { Pressed: () => PageMessage.HeardPress() },
        view: (press) =>
          NoView.render(h, {
            key: "b",
            props: { turn },
            fallback: () =>
              press
                .trigger(h.button.on("click", PageMessage.ClickedPress()))
                .children(`clicked ${clicked}, heard ${heard}`),
          }),
      }),
    ),
});

const FallbackUi = UiPlugin.api("acme/fallback-ui", { features: [NoInit, NoView, Failing] });

const rendered = [NoInit.toLayer(noInit), NoView.toLayer(noView)] as const;

export default UiPlugin.define(FallbackUi, {
  features: Layer.mergeAll(Failing.toLayer(failing), ...rendered),
  tabs: [Failing],
});
