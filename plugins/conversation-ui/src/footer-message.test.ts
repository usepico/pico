// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { settled } from "@usepico/composer-ui/testing";
import { ConversationUi, FooterView } from "@usepico/conversation-ui/api";
import { s1 } from "@usepico/conversation-ui/testing";
import { UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement } from "happy-dom";
import { daemonDouble, entry, reply, said, show } from "../test/conversation.ts";

const type = "acme/edit-ui/edit";

const View = FooterView(type);
const edit = UiPlugin.define(UiPlugin.api("acme/edit-ui", { features: [View] }), {
  features: View.toLayer(
    Html.component({
      name: "Edit",
      props: View.props,
      model: Schema.Struct({}),
      message: Schema.Never,
    }).make({
      init: () => ({}),
      update: ($) => $.model,
      view: (h) =>
        h.span
          .attr("data-item", "edit")
          .attr("data-last", String(h.props.last))
          .children(`${h.props.seq} ${h.props.at} ${h.props.text}`),
    }),
  ),
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make(type), under: "message" },
    ]),
  ],
});

const rows = (element: DomElement) => [
  ...element.querySelectorAll('[aria-label="Conversation"] > div > ol > li'),
];

const entries = () => [
  said("A", 1000),
  reply(2000, [{ type: "text", text: "a" }]),
  entry(
    s1,
    "input",
    { from: "acme/worker", text: "report", notice: true, start: 1 },
    "01KDVDNAZ9GMVY4WD7SY5WWN01",
    3000,
  ),
  said("B", 4000),
  reply(5000, [{ type: "text", text: "b" }]),
];

describe("the footer under a message of the user", () => {
  it.effect(
    "shows the items that say under message under each message of the user, with its seq, time and text, and under no notice or reply",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const all = entries();
        yield* daemon.commit(all);
        const { element } = yield* show(daemon, s1, [edit]);
        yield* settled(() => element.querySelectorAll("[data-item]").length === 2);
        const under = rows(element).flatMap((row) => {
          const item = row.querySelector('[data-footer="message"] [data-item]');
          return item === null
            ? []
            : [[row.getAttribute("data-type"), item.textContent, item.getAttribute("data-last")]];
        });
        expect(under).toStrictEqual([
          ["pico/conversation-ui/user", `${all[0]?.seq} 1000 A`, "false"],
          ["pico/conversation-ui/user", `${all[3]?.seq} 4000 B`, "false"],
        ]);
        expect(element.querySelectorAll("[data-item]")).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect("takes no room under a message when no plugin has an item for it", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.commit(entries());
      const { element } = yield* show(daemon, s1);
      yield* settled(
        () => element.querySelectorAll('[data-type="pico/conversation-ui/user"]').length === 2,
      );
      yield* settled(() => false);
      expect(element.querySelectorAll('[data-footer="message"]')).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
});
