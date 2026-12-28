// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { Control, ControlEvent, SettingsUi } from "@usepico/settings-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import {
  countKept,
  followTitle,
  leaveUnsaved,
  open,
  picoDouble,
  setting,
  wait,
} from "../test/settings-ui.ts";

const Color = Schema.String.annotate({ identifier: "acme/notes/Color" });
const Level = Schema.Literals(["low", "high"]).annotate({ identifier: "acme/notes/Level" });

const colors = [
  setting("acme/notes", "color", "Color", Color, "#00f"),
  setting("acme/notes", "accent", "Accent", Schema.NullOr(Color), null),
  setting("acme/notes", "palette", "Palette", Schema.Array(Color), ["#000"]),
  setting("acme/notes", "level", "Level", Level, "low"),
  setting("acme/notes", "tags", "Tags", Schema.Array(Schema.String), ["a"]),
  setting("acme/notes", "frame", "Frame", Schema.Struct({ width: Schema.Int }), {
    width: 2,
  } as Schema.Json),
];

const Message = UiSchema.TaggedEnum({ Chose: {}, Break: {} });

// A control with one button that reports #f00, and one that makes its view throw.
const supplier = (plugin: string, type: string) => {
  const Feature = Control(`${plugin}/color`);
  const View = Html.component({
    name: "ColorView",
    props: Feature.props,
    model: Schema.Struct({ broken: Schema.Boolean }),
    message: Message,
    events: ControlEvent,
  }).make({
    init: () => ({ broken: false }),
    update: {
      Chose: ($) => $.emit(ControlEvent.Changed({ value: "#f00" })),
      Break: ($) => $.evolve({ broken: true }),
    },
    view: (h, { broken }) => {
      if (broken) throw new Error("boom");
      return h.div
        .attr("data-color", JSON.stringify(h.props.value))
        .children(
          h.button
            .attrs({ type: "button", "aria-labelledby": h.props.labelledBy })
            .on("click", Message.Chose())
            .children("red"),
          h.button.attr("type", "button").on("click", Message.Break()).children("break"),
        );
    },
  });
  return UiPlugin.define(UiPlugin.api(plugin, { features: [Feature] }), {
    features: Feature.toLayer(View),
    hooks: [
      SettingsUi.hooks.controls.on("extend", (all) => ({ ...all, [type]: `${plugin}/color` })),
    ],
  });
};

describe("a control a plugin supplies for a named type", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it.effect(
    "draws the type, also nullable and in a list, by the plugin's Feature and saves what it reports, while an enum and a list of strings keep their own controls and a struct the JSON field",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble(colors, [], [supplier("acme/notes-color-ui", "acme/notes/Color")]);
        const page = yield* open(pico.layer);
        expect(
          page.all("[data-color]").map((each) => each.getAttribute("data-color")),
        ).toStrictEqual(['"#00f"', "null", '"#000"']);
        expect(page.field("acme/notes/level")?.tagName).toBe("TEXTAREA");
        expect(page.field("acme/notes/tags#0")?.tagName).toBe("INPUT");
        expect(page.field("acme/notes/frame")?.tagName).toBe("TEXTAREA");
        yield* page.click(page.one("[data-color] button"));
        expect(page.bar()).toBe("1 unsaved change");
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([
          { set: { "acme/notes/color": "#f00" }, reset: [] },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a change typed through the plugin's Feature across a reload", () =>
    Effect.gen(function* () {
      const color = colors.slice(2, 3);
      const supply = () => [supplier("acme/notes-color-ui", "acme/notes/Color")];
      const first = yield* open(picoDouble(color, [], supply()).layer);
      yield* first.click(first.one("[data-color] button"));
      expect(first.bar()).toBe("1 unsaved change");
      const slow = picoDouble(color, [], supply());
      slow.state.controlsDelay = "1 second";
      const reloaded = yield* open(slow.layer);
      yield* wait("3 seconds");
      expect(reloaded.bar()).toBe("1 unsaved change");
      expect(reloaded.one("[data-color]")?.getAttribute("data-color")).toBe('"#f00"');
    }).pipe(Effect.scoped),
  );

  it.effect(
    "marks the title with the same count as the bar when the controls arrive after the rows",
    () =>
      Effect.gen(function* () {
        const Shade = Schema.String.annotate({ identifier: "Shade" });
        const shade = [setting("acme/notes", "shade", "Shade", Shade, "#00f")];
        const supply = () => [supplier("acme/notes-color-ui", "Shade")];
        yield* Effect.gen(function* () {
          const first = yield* open(picoDouble(shade, [], supply()).layer);
          yield* first.click(first.one("[data-color] button"));
        }).pipe(Effect.scoped);
        const slow = picoDouble(shade, [], supply());
        slow.state.controlsDelay = "800 millis";
        const reloaded = yield* open(slow.layer);
        const title = yield* followTitle("settings");
        yield* wait("400 millis");
        expect([reloaded.bar(), title.now()]).toStrictEqual(["1 unsaved change", "● Settings"]);
        expect(countKept("settings")).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives a named struct the JSON field while no plugin supplies it, and saves what is typed",
    () =>
      Effect.gen(function* () {
        const Box = Schema.Struct({ width: Schema.Int }).annotate({ identifier: "acme/notes/Box" });
        const box = setting("acme/notes", "box", "Box", Box, { width: 2 } as Schema.Json);
        const pico = picoDouble([box]);
        const page = yield* open(pico.layer);
        expect(page.field("acme/notes/box")?.tagName).toBe("TEXTAREA");
        yield* page.type(page.field("acme/notes/box"), '{"width": 3}');
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([
          { set: { "acme/notes/box": { width: 3 } }, reset: [] },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives a named string the JSON field while no plugin supplies it, shows the saved value as JSON, and shows nothing of a change typed for the other form",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble(colors.slice(0, 1));
        const page = yield* open(pico.layer);
        const field = page.field("acme/notes/color") as HTMLTextAreaElement;
        expect(field.tagName).toBe("TEXTAREA");
        expect(field.value).toBe('"#00f"');
        yield* page.type(field, '"#abc"');
        expect(page.bar()).toBe("1 unsaved change");
        leaveUnsaved({
          drafts: { "acme/notes/color": { t: "text", text: "red" } },
          chosen: {},
          restart: "none",
        });
        const other = yield* open(picoDouble(colors.slice(0, 1)).layer);
        expect((other.field("acme/notes/color") as HTMLTextAreaElement).value).toBe('"#00f"');
        expect(other.bar()).toBe("");
      }).pipe(Effect.scoped),
  );

  it.effect("falls back to the JSON field when the plugin's view throws, which saves", () =>
    Effect.gen(function* () {
      const pico = picoDouble(
        colors.slice(0, 1),
        [],
        [supplier("acme/notes-color-ui", "acme/notes/Color")],
      );
      const page = yield* open(pico.layer);
      yield* page.click(page.byText("[data-color] button", "break"));
      const field = page.one("textarea");
      expect(field?.getAttribute("data-field")).toBe("acme/notes/color");
      yield* page.type(field, '"#abc"');
      yield* page.click(page.field("bar:main"));
      expect(pico.state.saves).toStrictEqual([{ set: { "acme/notes/color": "#abc" }, reset: [] }]);
    }).pipe(Effect.scoped),
  );

  it.effect("skips a handler that maps a type to another plugin's Feature", () =>
    Effect.gen(function* () {
      const supplied = supplier("acme/notes-color-ui", "acme/notes/Color");
      const taker = UiPlugin.define(UiPlugin.api("acme/zthief-ui", {}), {
        hooks: [
          SettingsUi.hooks.controls.on("extend", (all) => ({
            ...all,
            "acme/notes/Level": "acme/notes-color-ui/color",
          })),
        ],
      });
      const taken = picoDouble(colors.slice(3, 4), [], [supplied, taker]);
      const level = yield* open(taken.layer);
      expect(level.field("acme/notes/level")?.tagName).toBe("TEXTAREA");
      const thief = UiPlugin.define(UiPlugin.api("acme/thief-ui", {}), {
        hooks: [
          SettingsUi.hooks.controls.on("extend", (all) => ({
            ...all,
            "acme/notes/Color": "acme/notes-color-ui/color",
          })),
        ],
      });
      const pico = picoDouble(colors.slice(0, 1), [], [thief]);
      const page = yield* open(pico.layer);
      expect(page.all("[data-color]")).toHaveLength(0);
    }).pipe(Effect.scoped),
  );
});
