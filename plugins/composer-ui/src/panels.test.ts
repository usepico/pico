// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { ComposerUi, PanelEvent, PanelView } from "@usepico/composer-ui/api";
import {
  click,
  fieldText,
  messageField,
  pressEnter,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { Seq } from "@usepico/transcript/api";
import { Drafts, startEdit, UiPlugin } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import type { Element as DomElement } from "happy-dom";
import { daemonDouble, openWindow, show, unsent } from "../test/composer.ts";

const s1 = sessionId(1);

const PanelMessage = UiSchema.TaggedEnum({
  Takes: {},
  Gives: { focus: Schema.Boolean },
  Break: {},
});

// A panel with a button for each event, and one that makes its own view throw.
const panel = (plugin: string, typeOf = `${plugin}/card`) => {
  const View = PanelView(typeOf);
  const Card = Html.component({
    name: "Card",
    props: View.props,
    model: Schema.Struct({ broken: Schema.Boolean }),
    message: PanelMessage,
    events: PanelEvent,
  }).make({
    init: () => ({ broken: false }),
    update: {
      Takes: ($) => $.emit(PanelEvent.Takes()),
      Gives: ($, { focus }) => $.emit(PanelEvent.Gives({ focus })),
      Break: ($) => $.evolve({ broken: true }),
    },
    view: (h, { broken }) => {
      if (broken) throw new Error("boom");
      const button = (label: string, message: typeof PanelMessage.Type) =>
        h.button
          .attr("type", "button")
          .attr("aria-label", `${plugin} ${label}`)
          .on("click", message)
          .children(label);
      return h.div
        .attr("aria-label", plugin)
        .children(
          button("takes", PanelMessage.Takes()),
          button("gives", PanelMessage.Gives({ focus: false })),
          button("gives focus", PanelMessage.Gives({ focus: true })),
          button("breaks", PanelMessage.Break()),
        );
    },
  });
  return UiPlugin.define(UiPlugin.api(plugin, { features: [View] }), {
    features: View.toLayer(Card),
    hooks: [
      ComposerUi.hooks.panels.on("extend", (panels) => [...panels, { type: typeOf as never }]),
    ],
  });
};

const taken = (element: DomElement) => element.querySelector("form") === null;
const press = (element: DomElement, plugin: string, label: string) =>
  click(element, `button[aria-label="${plugin} ${label}"]`);

describe("panels", () => {
  it.effect(
    "shows a panel above the message field, hides the field while the panel takes its place, and brings it back with the draft and the unsent message it had",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.answerNext({ _tag: "NoSession" });
        const { element, field } = yield* show(daemon, s1, undefined, [panel("acme/one")]);
        yield* settled(() => element.querySelector('[aria-label="acme/one"]') !== null);
        typeInto(field, "unsent text");
        pressEnter(field, {});
        yield* settled(() => unsent(element).length === 1);
        typeInto(field, "kept text");
        yield* settled(() => fieldText(field) === "kept text");

        press(element, "acme/one", "takes");
        yield* settled(() => taken(element));
        expect(messageField(element)).toBeNull();
        expect(unsent(element)).toHaveLength(1);
        expect(element.querySelector('[aria-label="acme/one"]')).not.toBeNull();

        press(element, "acme/one", "gives");
        yield* settled(() => !taken(element));
        expect(fieldText(messageField(element))).toBe("kept text");
        expect(unsent(element)).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the message field while an edit is open, whatever panel takes its place, and lets the panel take it once the edit is over",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const drafts = Context.get(yield* Layer.build(memoryDrafts()), Drafts);
        const { show } = yield* openWindow(daemon, undefined, Layer.succeed(Drafts, drafts), [
          panel("acme/one"),
        ]);
        const { element } = yield* show(s1);
        yield* settled(() => element.querySelector('[aria-label="acme/one"]') !== null);
        yield* drafts.update(s1, (draft) =>
          startEdit(draft, { input: Seq.make(7), text: "B", images: [] }),
        );
        press(element, "acme/one", "takes");
        yield* settled(
          () => messageField(element) !== null && fieldText(messageField(element)) === "B",
        );
        expect(taken(element)).toBe(false);
        yield* drafts.update(s1, ({ edit: _gone, ...draft }) => draft);
        yield* settled(() => taken(element));
      }).pipe(Effect.scoped),
  );

  it.effect("gives the focus to the message field only when the panel says so", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, undefined, [panel("acme/one")]);
      yield* settled(() => element.querySelector('[aria-label="acme/one"]') !== null);
      press(element, "acme/one", "takes");
      yield* settled(() => taken(element));
      press(element, "acme/one", "gives");
      yield* settled(() => !taken(element));
      expect(document.activeElement).not.toBe(messageField(element));
      press(element, "acme/one", "takes");
      yield* settled(() => taken(element));
      press(element, "acme/one", "gives focus");
      yield* settled(() => document.activeElement === messageField(element));
      expect(document.activeElement).toBe(messageField(element));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends a retried message and drops a discarded one while a panel holds the field's place",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.answerNext({ _tag: "NoSession" });
        yield* daemon.answerNext({ _tag: "NoSession" });
        const { element, field } = yield* show(daemon, s1, undefined, [panel("acme/one")]);
        yield* settled(() => element.querySelector('[aria-label="acme/one"]') !== null);
        for (const text of ["one", "two"]) {
          typeInto(field, text);
          pressEnter(field, {});
          yield* settled(() => fieldText(field) === "");
        }
        yield* settled(() => unsent(element).length === 2);
        press(element, "acme/one", "takes");
        yield* settled(() => taken(element));
        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => daemon.sent.length === 3);
        click(element, '[aria-label="Unsent message"] button:last-of-type');
        yield* settled(() => unsent(element).length === 0);
        expect(daemon.sent.map(({ text }) => text)).toStrictEqual(["one", "two", "one"]);
        expect(element.querySelector('[aria-label="acme/one"]')).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the field away until every panel that took its place has given it back", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, undefined, [
        panel("acme/one"),
        panel("acme/two"),
      ]);
      yield* settled(() => element.querySelector('[aria-label="acme/two"]') !== null);
      press(element, "acme/one", "takes");
      press(element, "acme/two", "takes");
      yield* settled(() => taken(element));
      press(element, "acme/two", "gives");
      yield* settled(() => element.querySelector("form") !== null);
      expect(taken(element)).toBe(true);
      press(element, "acme/one", "gives");
      yield* settled(() => !taken(element));
      expect(taken(element)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives the field back when the panel that took its place fails, and leaves the other panel as it was",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1, undefined, [
          panel("acme/good"),
          panel("acme/bad"),
        ]);
        yield* settled(() => element.querySelector('[aria-label="acme/bad"]') !== null);
        press(element, "acme/bad", "takes");
        yield* settled(() => taken(element));
        press(element, "acme/bad", "breaks");
        yield* settled(() => !taken(element));
        expect(messageField(element)).not.toBeNull();
        expect(element.querySelector('[aria-label="acme/bad"]')).toBeNull();
        expect(element.querySelector('[aria-label="acme/good"]')).not.toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("skips a handler that adds a panel outside its own plugin's types", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s1, undefined, [
        panel("acme/one", "acme/other/card"),
      ]);
      yield* settled(() => element.querySelector("form") !== null);
      yield* settled(() => false);
      expect(element.querySelector('[aria-label="acme/one"]')).toBeNull();
      expect(taken(element)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("skips a handler that lists a panel type twice", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const twice = panel("acme/one");
      const { element } = yield* show(daemon, s1, undefined, [
        {
          ...twice,
          hooks: twice.hooks.flatMap((handler) => [
            handler,
            { ...handler, run: (value: unknown) => [...(value as []), { type: "acme/one/card" }] },
          ]),
        },
      ]);
      yield* settled(() => element.querySelector("form") !== null);
      yield* settled(() => false);
      expect(element.querySelectorAll('[aria-label="acme/one"]')).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("starts the hook's value empty for the first handler", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const seen: Array<unknown> = [];
      const watcher = UiPlugin.define(UiPlugin.api("acme/watch", {}), {
        hooks: [
          ComposerUi.hooks.panels.on("init", (panels) => {
            seen.push(panels);
            return panels;
          }),
        ],
      });
      const { element } = yield* show(daemon, s1, undefined, [watcher]);
      yield* settled(() => seen.length > 0);
      expect(seen[0]).toStrictEqual([]);
      expect(element.querySelector("form")).not.toBeNull();
    }).pipe(Effect.scoped),
  );
});
