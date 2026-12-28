// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { modelsUi } from "@usepico/models-ui/testing";
import { listed, picoDouble } from "../test/picker.ts";
import { showSelect } from "../test/select.ts";

const a = listed("acme", "a-1", "Alpha One", "low", "medium", "high");
const b = listed("acme", "b-1", "Beta One", "low", "medium", "high");
const c = listed("other", "c-1", "Gamma", "low", "max");
const d = listed("other", "d-1", "Delta");

const ready = Effect.gen(function* () {
  const pico = yield* picoDouble;
  yield* pico.listModels([a, b, c, d]);
  return pico;
});

const alpha = { provider: "acme", model: "a-1", effort: "high" };

describe("the closed field", () => {
  it.effect(
    "shows None for an empty value, the name and effort of a listed model, the id of one that is not listed, and asks for a model where null is no value",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        expect((yield* showSelect(pico)).chip()).toBe("None");
        expect((yield* showSelect(pico, { value: alpha })).chip()).toBe("Alpha One · High");
        expect(
          (yield* showSelect(pico, { value: { provider: "gone", model: "old-1" } })).chip(),
        ).toBe("old-1");
        expect((yield* showSelect(pico, { nullable: false })).chip()).toBe("Select model");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is named by the setting's name and its current value, described by the hint and error, and says when it is invalid",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* showSelect(pico, { value: alpha });
        const field = window.find('[aria-haspopup="dialog"]');
        expect(field.getAttribute("aria-labelledby")?.split(" ")[0]).toBe("name");
        expect(field.getAttribute("aria-labelledby")?.split(" ")[1]).toBe(field.id);
        expect(field.getAttribute("aria-describedby")).toBe("hint");
        expect(field.getAttribute("aria-invalid")).toBe("false");
        const invalid = yield* showSelect(pico, { invalid: true });
        expect(invalid.find('[aria-haspopup="dialog"]').getAttribute("aria-invalid")).toBe("true");
      }).pipe(Effect.scoped),
  );

  it.effect("follows the value the page holds, as after Undo", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      const window = yield* showSelect(pico, { value: alpha });
      yield* window.setValue({ provider: "other", model: "c-1", effort: "max" });
      expect(window.chip()).toBe("Gamma · Max");
      yield* window.setValue(null);
      expect(window.chip()).toBe("None");
    }).pipe(Effect.scoped),
  );
});

describe("the menu", () => {
  it.effect(
    "lists the empty choice and providers named with an empty string and with none as separate rows",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoDouble;
        yield* pico.listModels([listed("", "x-1", "Xray"), listed("none", "n-1", "November"), a]);
        const window = yield* showSelect(pico);
        yield* window.open;
        expect(window.lines()).toStrictEqual([
          ">* None",
          "",
          "   Xray",
          "none",
          "   November",
          "acme",
          "   Alpha One, no effort chosen",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists the empty choice first, active and marked while the value is empty, then the ready models by provider",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* showSelect(pico);
        yield* window.open;
        expect(window.lines()).toStrictEqual([
          ">* None",
          "acme",
          "   Alpha One, no effort chosen",
          "   Beta One, no effort chosen",
          "other",
          "   Gamma, no effort chosen",
          "   Delta",
        ]);
        expect(window.find('[role="dialog"]').getAttribute("aria-labelledby")).toBe("name");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "makes the first row active after a search, so that Enter picks the row at the top, which is the empty choice when its name matches",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* showSelect(pico, { value: alpha });
        yield* window.open;
        yield* window.type("one");
        expect(window.lines()).toStrictEqual([
          ">  None",
          "acme",
          " * Alpha One, High effort",
          "   Beta One, High effort",
        ]);
        yield* window.press("Enter");
        expect(window.changes()).toStrictEqual([null]);
      }).pipe(Effect.scoped),
  );

  it.effect("has no empty choice where null is no value of the setting", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      const window = yield* showSelect(pico, { value: alpha, nullable: false });
      yield* window.open;
      expect(window.lines()[1]).toBe(">* Alpha One, High effort");
      expect(window.lines().some((line) => line?.includes("None"))).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "finds the empty choice by its name and leaves it out of a search for a model, and reports nothing while it opens, searches and closes",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* showSelect(pico, { value: alpha });
        yield* window.open;
        yield* window.type("non");
        expect(window.lines()).toStrictEqual([">  None"]);
        yield* window.type("alpha");
        expect(window.lines()).toStrictEqual(["acme", ">* Alpha One, High effort"]);
        yield* window.type("zzz");
        expect(window.lines()).toStrictEqual(["No matching models"]);
        yield* window.press("Escape");
        expect(window.isOpen()).toBe(false);
        expect(window.find('[aria-haspopup="dialog"]')).toBe(document.activeElement);
        expect(window.changes()).toStrictEqual([]);
        expect(window.chip()).toBe("Alpha One · High");
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the id of a saved model that is not listed through opening and closing", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      const window = yield* showSelect(pico, { value: { provider: "gone", model: "old-1" } });
      yield* window.open;
      yield* window.press("Escape");
      yield* window.open;
      yield* window.click(window.find('[aria-haspopup="dialog"]'));
      expect(window.chip()).toBe("old-1");
      expect(window.changes()).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "says why there are no models while pico is offline, and still offers the empty choice",
    () =>
      Effect.gen(function* () {
        const pico = yield* picoDouble;
        yield* pico.disconnect;
        const window = yield* showSelect(pico, { value: alpha });
        yield* window.open;
        expect(window.lines()).toStrictEqual([
          ">  None",
          "Models available when connected to pico",
        ]);
        expect(window.chip()).toBe("a-1 · High");
        yield* window.type("none");
        expect(window.lines()).toStrictEqual([
          ">  None",
          "Models available when connected to pico",
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("a pick", () => {
  it.effect(
    "asks for an effort of a model that has some, then reports the model with it and gives the focus back to the field",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* showSelect(pico);
        yield* window.open;
        yield* window.type("beta");
        yield* window.press("Enter");
        expect(window.hint()).toBe("Pick an effort for Beta One.");
        expect(window.changes()).toStrictEqual([]);
        yield* window.press("ArrowRight");
        yield* window.press("ArrowRight");
        yield* window.press("Enter");
        expect(window.changes()).toStrictEqual([
          { provider: "acme", model: "b-1", effort: "medium" },
        ]);
        expect(window.isOpen()).toBe(false);
        expect(window.find('[aria-haspopup="dialog"]')).toBe(document.activeElement);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reports a model with no efforts at once, and an effort button's model with its effort",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* showSelect(pico);
        yield* window.open;
        yield* window.click(window.row("Delta"));
        expect(window.changes()).toStrictEqual([{ provider: "other", model: "d-1" }]);
        yield* window.open;
        yield* window.point(window.row("Alpha One"));
        yield* window.click(window.find('button[aria-label="Effort Low"]'));
        expect(window.changes()).toStrictEqual([
          { provider: "other", model: "d-1" },
          { provider: "acme", model: "a-1", effort: "low" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("reports null for the empty choice", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      const window = yield* showSelect(pico, { value: alpha });
      yield* window.open;
      yield* window.click(window.row("None"));
      expect(window.changes()).toStrictEqual([null]);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the effort of the current model when the same model is picked again", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      const window = yield* showSelect(pico, { value: alpha });
      yield* window.open;
      yield* window.type("alpha");
      yield* window.press("Enter");
      expect(window.changes()).toStrictEqual([alpha]);
    }).pipe(Effect.scoped),
  );
});

describe("the Feature", () => {
  it("is mapped to the type pico/models/ModelRef by a handler of the controls hook, with a name under pico/models-ui", () => {
    const handlers = modelsUi.hooks.filter(({ hook }) => hook === "pico/settings-ui/controls");
    expect(
      handlers.map(({ run }) => run({ "acme/notes/Color": "acme/color-ui/color" })),
    ).toStrictEqual([
      {
        "acme/notes/Color": "acme/color-ui/color",
        "pico/models/ModelRef": "pico/models-ui/model-select",
      },
    ]);
  });
});
