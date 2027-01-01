import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Component from "effect/ui/Component";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";

const props = Schema.Struct({ turn: Schema.Int });
const still = { model: Schema.Struct({}), message: Schema.Never };

// No plugin provides these two.
class Absent extends Feature.Service<Absent>()("acme/absent-ui/outer", { props }) {}
class AlsoAbsent extends Feature.Service<AlsoAbsent>()("acme/absent-ui/inner", { props }) {}
const AbsentOriginal = UiPlugin.original(Absent);

class Shown extends Feature.Service<Shown>()("acme/fallback-ui/shown", { props }) {}
class NoInit extends Feature.Service<NoInit>()("acme/fallback-ui/no-init", { props }) {}
class NoView extends Feature.Service<NoView>()("acme/fallback-ui/no-view", { props }) {}

const shown = Html.component({ name: "Shown", props, ...still }).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p(`shown ${h.props.turn}`),
});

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
      h.div.attr("data-testid", "acme/fallback-ui/fallbacks").children(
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
    ),
});

const UnreadyMessage = UiSchema.TaggedEnum({ FailedLayer: {} });

// A component below a Layer that is not ready. It draws only fallbacks, and a Feature inside one is
// looked up in the context above that Layer, while a bound child waits for the Layer.
const unready = (name: string, layer: Layer.Layer<never, string>) =>
  Component.provide(
    Html.component({
      name,
      props,
      model: Schema.Struct({}),
      message: UnreadyMessage,
      children: ({ props }) => ({ bound: Component.child(AlsoAbsent, { key: "bound", props }) }),
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        Absent.render(h, {
          props: h.props,
          fallback: (result) =>
            h.div(
              `${name}: ${why(result)}, `,
              AlsoAbsent.render(h, {
                props: h.props,
                fallback: said(h, "inner", h.props.turn),
              }),
              h.children.bound({ fallback: said(h, "bound", h.props.turn) }),
            ),
        }),
    }),
    layer,
    { onFailure: () => UnreadyMessage.FailedLayer() },
  );

const Waiting = unready("waiting", Layer.effectDiscard(Effect.never));
const Failed = unready("failed", Layer.effectDiscard(Effect.fail("no layer")));

class Missing extends Feature.Service<Missing>()("acme/fallback-ui/missing", {
  props: Schema.Struct({}),
}) {}

const missing = Html.component({
  name: "Missing",
  props: Missing.props,
  model: Schema.Struct({ turn: Schema.Int }),
  message: PageMessage,
  children: ({ model }) => ({ bound: Component.child(Absent, { key: "bound", props: model }) }),
}).make({
  init: () => ({ turn: 0 }),
  update: ($) => $.evolve({ turn: (turn) => turn + 1 }),
  view: (h, { turn }) =>
    h.section.children(
      h.button.on("click", PageMessage.ClickedNext()).children("Next"),
      h.div.attr("data-testid", "acme/fallback-ui/fallbacks").children(
        Absent.render(h, { key: "a", props: { turn }, fallback: said(h, "absent", turn) }),
        AbsentOriginal.render(h, { props: { turn }, fallback: said(h, "original", turn) }),
        h.children.bound({ fallback: said(h, "bound", turn) }),
        Absent.render(h, {
          key: "b",
          props: { turn },
          fallback: (result) =>
            h.div(
              `outer: ${why(result)}, `,
              AlsoAbsent.render(h, { props: { turn }, fallback: said(h, "inner", turn) }),
              Shown.render(h, { props: { turn }, fallback: said(h, "shown", turn) }),
            ),
        }),
        Waiting(h, { props: { turn } }),
        Failed(h, { props: { turn } }),
      ),
    ),
});

const FallbackUi = UiPlugin.api("acme/fallback-ui", {
  features: [Shown, NoInit, NoView, Failing, Missing],
});

const rendered = [Shown.toLayer(shown), NoInit.toLayer(noInit), NoView.toLayer(noView)] as const;

export default UiPlugin.define(FallbackUi, {
  features: Layer.mergeAll(Failing.toLayer(failing), Missing.toLayer(missing), ...rendered),
  tabs: [Failing, Missing],
});
