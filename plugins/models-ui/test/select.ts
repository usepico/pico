// Shows pico/models-ui's ModelSelect in a happy-dom element as the Settings page draws a control: beside
// the setting's name and hint, with the value from props, which a test changes as the page does when it
// holds an unsaved change. The window lists what the control reported as Changed.
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { ModelSelect } from "@usepico/models-ui/api";
import type { ControlOf } from "@usepico/settings-ui/api";
import { modelsUi } from "@usepico/models-ui/testing";
import { frame, idle, type picoDouble } from "./picker.ts";

const RootMessage = UiSchema.TaggedEnum({ Changed: { value: Schema.Json } });

const SelectProps = Schema.Struct({
  value: Schema.Json,
  nullable: Schema.Boolean,
  invalid: Schema.Boolean,
});
export type SelectProps = typeof SelectProps.Type;

const Root = Html.component({
  name: "SelectRoot",
  props: SelectProps,
  model: Schema.Struct({ changes: Schema.Array(Schema.Json) }),
  message: RootMessage,
}).make({
  init: () => ({ changes: [] }),
  update: { Changed: ($, { value }) => $.evolve({ changes: (all) => [...all, value] }) },
  view: (h, { changes }) =>
    h.div.attr("data-changes", JSON.stringify(changes)).children(
      h.span.attr("id", "name").children("Title model"),
      h.p.attr("id", "hint").children("Names each session after its first exchange."),
      ModelSelect.render(h, {
        key: "pico/titles/model",
        props: {
          value: h.props.value,
          nullable: h.props.nullable,
          schema: {},
          disabled: false,
          invalid: h.props.invalid,
          labelledBy: "name",
          describedBy: "hint",
        },
        onEmit: { Changed: ({ value }) => RootMessage.Changed({ value }) },
        fallback: () => h.p("Loading the Feature"),
      }),
      h.button.attr("type", "button").attr("id", "after").children("After"),
    ),
});

let windows = 0;

export const showSelect = (
  pico: Effect.Success<typeof picoDouble>,
  props: Partial<SelectProps> = {},
) =>
  Effect.gen(function* () {
    const window = yield* frame(
      pico,
      modelsUi.features as Layer.Layer<ControlOf<"pico/models-ui/model-select">, never, never>,
      (element, context) =>
        BrowserHost.mountEffect(
          Root,
          { value: null, nullable: true, invalid: false, ...props },
          element as never,
          { head: false, key: `select-${++windows}` },
        ).pipe(Effect.provideContext(context)),
    );
    return {
      ...window,
      // What the control reported, in order.
      changes: (): ReadonlyArray<unknown> =>
        JSON.parse(window.find("[data-changes]").getAttribute("data-changes") ?? "[]"),
      // The page showing another value, as after Undo or a pick it holds.
      setValue: (value: SelectProps["value"]) =>
        Effect.andThen(
          Effect.sync(() => window.root.setProps({ value, nullable: true, invalid: false })),
          idle,
        ),
    };
  });
