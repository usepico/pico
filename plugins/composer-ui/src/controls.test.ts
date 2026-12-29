// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { ComposerUi, ControlView } from "@usepico/composer-ui/api";
import { sessionId, settled } from "@usepico/composer-ui/testing";
import { warningsInto } from "@usepico/kernel/testing";
import { UiPlugin } from "@usepico/ui/client";
import type { Element as DomElement } from "happy-dom";
import { daemonDouble, show } from "../test/composer.ts";

const s1 = sessionId(1);
const s2 = sessionId(2);

const addsControl = (plugin: string, type: string) =>
  ComposerUi.hooks.controls.on("extend", (controls) => [...controls, { type: type as never }]);

const Nothing = UiSchema.TaggedEnum({ Nothing: {} });

const labelled = (type: string, text: (session: string) => string) => {
  const View = ControlView(type);
  const Control = Html.component({
    name: "Control",
    props: View.props,
    model: Schema.Struct({}),
    message: Nothing,
  }).make({
    init: () => ({}),
    update: { Nothing: ($) => $.model },
    view: (h) => h.span.attr("data-control", type).children(text(h.props.session)),
  });
  return View.toLayer(Control);
};

const control = (
  plugin: string,
  name = "gauge",
  text = (session: string) => `${plugin} ${session}`,
) =>
  UiPlugin.define(UiPlugin.api(plugin, { features: [ControlView(`${plugin}/${name}`)] }), {
    features: labelled(`${plugin}/${name}`, text),
    hooks: [addsControl(plugin, `${plugin}/${name}`)],
  });

const row = (element: DomElement) => element.querySelector("form > div:last-of-type");
const kinds = (element: DomElement) =>
  [...(row(element)?.children ?? [])].map(
    (child) => child.getAttribute("data-control") ?? child.tagName,
  );
const shown = (element: DomElement) =>
  [...element.querySelectorAll("[data-control]")].map((each) => each.textContent);

describe("controls", () => {
  it.effect(
    "shows a control of each listed type in the row after the model picker, with the session",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const { element } = yield* show(daemon, s1, undefined, [
          control("acme/one"),
          control("acme/two"),
        ]);
        yield* settled(() => shown(element).length === 2);
        expect(shown(element)).toStrictEqual([`acme/one ${s1}`, `acme/two ${s1}`]);
        const order = kinds(element);
        expect(order.indexOf("acme/one/gauge")).toBeGreaterThan(0);
        expect(order.indexOf("acme/two/gauge")).toBe(order.indexOf("acme/one/gauge") + 1);
        expect(order.at(-1)).toBe("BUTTON");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows no control for a type whose Feature no plugin provides, and no gap in its place",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const unprovided = UiPlugin.define(UiPlugin.api("acme/ghost", {}), {
          hooks: [addsControl("acme/ghost", "acme/ghost/gauge")],
        });
        const { element } = yield* show(daemon, s1, undefined, [unprovided, control("acme/one")]);
        yield* settled(() => shown(element).length === 1);
        const bare = [...(row(element)?.children ?? [])].filter(
          (child) => child.getAttribute("data-control") === null && child.tagName === "SPAN",
        );
        expect(shown(element)).toStrictEqual([`acme/one ${s1}`]);
        expect(bare.length).toBeGreaterThanOrEqual(1);
        expect(bare.map((child) => child.innerHTML)).toStrictEqual(bare.map(() => ""));
      }).pipe(Effect.scoped),
  );

  it.effect("lets another plugin drop a control or move it", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const arranger = UiPlugin.define(UiPlugin.api("acme/zed", {}), {
        hooks: [
          ComposerUi.hooks.controls.on("filter", (controls) =>
            controls.filter(({ type }) => type !== "acme/one/gauge").reverse(),
          ),
        ],
      });
      const { element } = yield* show(daemon, s1, undefined, [
        control("acme/one"),
        control("acme/two"),
        control("acme/three"),
        arranger,
      ]);
      yield* settled(() => shown(element).length === 2);
      expect(shown(element)).toStrictEqual([`acme/two ${s1}`, `acme/three ${s1}`]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "skips a handler that adds a control outside its own plugin's types, with a warning that names the plugin and the type",
    () => {
      const warnings: Array<string> = [];
      return Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        const other = UiPlugin.define(UiPlugin.api("acme/other", {}), {
          features: labelled("acme/other/gauge", () => "other"),
          hooks: [],
        });
        const { element } = yield* show(daemon, s1, undefined, [
          control("acme/good"),
          UiPlugin.define(UiPlugin.api("acme/thief", {}), {
            hooks: [addsControl("acme/thief", "acme/other/gauge")],
          }),
          other,
        ]);
        yield* settled(() => shown(element).length === 1);
        yield* settled(() => false);
        expect(shown(element)).toStrictEqual([`acme/good ${s1}`]);
        expect(warnings).toStrictEqual([expect.stringContaining("acme/thief")]);
        expect(warnings[0]).toContain("acme/other/gauge");
      }).pipe(Effect.provide(warningsInto(warnings)), Effect.scoped);
    },
  );

  it.effect("skips a handler that lists a control type twice", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const once = control("acme/one");
      const { element } = yield* show(daemon, s1, undefined, [
        { ...once, hooks: [...once.hooks, ...once.hooks] },
      ]);
      yield* settled(() => shown(element).length === 1);
      yield* settled(() => false);
      expect(shown(element)).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("gives a control the session of its composer", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const { element } = yield* show(daemon, s2, undefined, [control("acme/one")]);
      yield* settled(() => shown(element).length === 1);
      expect(shown(element)).toStrictEqual([`acme/one ${s2}`]);
    }).pipe(Effect.scoped),
  );

  it.effect("starts the hook's value empty for the first handler", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      const seen: Array<unknown> = [];
      const watcher = UiPlugin.define(UiPlugin.api("acme/watch", {}), {
        hooks: [
          ComposerUi.hooks.controls.on("init", (controls) => {
            seen.push(controls);
            return controls;
          }),
        ],
      });
      yield* show(daemon, s1, undefined, [watcher]);
      yield* settled(() => seen.length > 0);
      expect(seen[0]).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});
