import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import {
  AttachButton,
  AttachEvent,
  ComposerUi,
  ItemView,
  itemTypes,
  type RowItem,
  SendButton,
  SendEvent,
} from "@usepico/composer-ui/api";
import { sessionId, settled } from "@usepico/composer-ui/testing";
import { UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement, Window } from "happy-dom";
import { daemonDouble } from "./composer.ts";

export const s1 = sessionId(1);
export const s2 = sessionId(2);
export const dom = globalThis as unknown as Window;
export const idle = settled(() => false);

export const { attach, model, send } = itemTypes;
export const left = (type: ActionName): RowItem => ({ type, side: "left" });
export const right = (type: ActionName): RowItem => ({ type, side: "right" });

export const arranging = (
  plugin: string,
  arrange: (items: ReadonlyArray<RowItem>) => ReadonlyArray<RowItem>,
) =>
  UiPlugin.define(UiPlugin.api(plugin, {}), {
    hooks: [ComposerUi.hooks.row.on("filter", arrange)],
  });

export const chip = (
  plugin: string,
  side: RowItem["side"] = "left",
  text = (session: string) => session,
) => {
  const type = ActionName.make(`${plugin}/chip`);
  const View = ItemView(type);
  const Chip = Html.component({
    name: "Chip",
    props: View.props,
    model: Schema.Struct({}),
    message: Schema.Never,
  }).make({
    init: () => ({}),
    update: ($) => $.model,
    view: (h) => h.span.attr("data-item", type).children(text(h.props.session)),
  });
  return {
    type,
    plugin: UiPlugin.define(UiPlugin.api(plugin, { features: [View] }), {
      features: View.toLayer(Chip),
      hooks: [ComposerUi.hooks.row.on("extend", (items) => [...items, { type, side }])],
    }),
  };
};

const Pressing = UiSchema.TaggedEnum({ Click: {}, Late: {}, Pressed: {} });

export interface OwnSendOptions {
  readonly emits?: number;
  readonly untyped?: boolean;
  readonly latch?: Latch.Latch;
}

class Later extends Command.Service<Later>()("test/Later", { args: {} }) {}

// A plugin's own send button: a click emits Pressed `emits` times in one task, and a click on its [data-late]
// span emits it once, after the latch opens.
export const ownSend = ({ emits = 1, untyped = false, latch }: OwnSendOptions = {}) => {
  let emitted = 0;
  const View = Html.component({
    name: "OwnSend",
    props: SendButton.props,
    model: Schema.Struct({}),
    message: Pressing,
    events: SendEvent,
  }).make({
    init: () => ({}),
    update: {
      Click: ($) => {
        emitted += emits;
        let next = $.emit(SendEvent.Pressed());
        for (let at = 1; at < emits; at += 1) next = next.emit(SendEvent.Pressed());
        return next;
      },
      Late: ($) => $.run(Later.make({}).pipe(Command.map(() => Pressing.Pressed()))),
      Pressed: ($) => $.emit(SendEvent.Pressed()),
    },
    view: (h) =>
      h.span.children(
        h.button
          .attrs({
            "data-own-send": h.props.state,
            "data-empty": String(h.props.empty),
            "data-disabled": String(h.props.disabled),
            "aria-describedby": h.props.describedBy,
            type: untyped ? undefined : "button",
          })
          .on("click", Pressing.Click())
          .children(h.props.state),
        h.span.attr("data-late", "").on("click", Pressing.Late()),
      ),
  });
  const plugin = UiPlugin.define(UiPlugin.api("acme/own-send", {}), {
    features: SendButton.toLayer(View).pipe(
      Layer.provide(
        Later.toLayer(Effect.succeed(() => (latch === undefined ? Effect.void : latch.await))),
      ),
    ),
  });
  return { ...plugin, emitted: () => emitted };
};

export const blankSend = UiPlugin.define(UiPlugin.api("acme/blank-send", {}), {
  features: SendButton.toLayer(
    Html.component({
      name: "BlankSend",
      props: SendButton.props,
      model: Schema.Struct({}),
      message: Schema.Never,
      events: SendEvent,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) => h.span,
    }),
  ),
});

const Choosing = UiSchema.TaggedEnum({ Click: {}, Late: {} });

// A plugin's own attach button: a click chooses the files, and a click on its [data-late] span does after the
// latch opens.
export const ownAttach = (files: ReadonlyArray<File>, latch?: Latch.Latch) => {
  const View = Html.component({
    name: "OwnAttach",
    props: AttachButton.props,
    model: Schema.Struct({}),
    message: Choosing,
    events: AttachEvent,
  }).make({
    init: () => ({}),
    update: {
      Click: ($) => $.emit(AttachEvent.Chosen({ files })),
      Late: ($) => $.run(Later.make({}).pipe(Command.map(() => Choosing.Click()))),
    },
    view: (h) =>
      h.span.children(
        h.button.attr("data-own-attach", "").on("click", Choosing.Click()),
        h.span.attr("data-late", "").on("click", Choosing.Late()),
      ),
  });
  return UiPlugin.define(UiPlugin.api("acme/own-attach", {}), {
    features: AttachButton.toLayer(View).pipe(
      Layer.provide(
        Later.toLayer(Effect.succeed(() => (latch === undefined ? Effect.void : latch.await))),
      ),
    ),
  });
};

export const own = (element: DomElement) => element.querySelector("[data-own-send]");
export const press = (element: DomElement, selector: string, detail = 1) => {
  const target = element.querySelector(selector);
  if (target === null) throw new Error(`nothing matches ${selector}`);
  target.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, cancelable: true, detail }));
};
export const state = (element: DomElement) => own(element)?.getAttribute("data-own-send");

export const until = (check: () => boolean) =>
  Effect.andThen(settled(check), () =>
    check() ? Effect.void : Effect.die(new Error("the page did not come to the state in time")),
  );

export const rowIs = (element: DomElement, expected: ReadonlyArray<string>) =>
  settled(() => names(element).join() === expected.join()).pipe(
    Effect.andThen(() => Effect.sync(() => expect(names(element)).toStrictEqual(expected))),
  );

export const mark = (daemon: Effect.Success<typeof daemonDouble>, kind: "run-start" | "run-end") =>
  daemon.record({ session: s1, id: kind, text: "" }, kind);

// What the row shows, in document order: the attach input, pico's own picker, pico's send button, and the
// items of plugins.
export const names = (element: DomElement) =>
  [
    ...element.querySelectorAll(
      'input[type="file"], [aria-label="Own picker"], [data-item], [data-own-send], button[type="submit"], button[data-stop]',
    ),
  ].map((each) =>
    each.getAttribute("type") === "file"
      ? "attach"
      : each.getAttribute("aria-label") === "Own picker"
        ? "model"
        : each.hasAttribute("data-item")
          ? (each.getAttribute("data-item") ?? "")
          : "send",
  );
