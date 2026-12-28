// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { SessionId } from "@usepico/transcript/api";
import { WorkspaceId } from "@usepico/workspaces/api";
import { idle, listed, picoDouble, s1, s2, show } from "../test/picker.ts";

const a = listed("acme", "a-1", "Alpha One", "low", "medium", "high");
const b = listed("acme", "b-1", "Beta One", "low", "medium", "high");
const c = listed("other", "c-1", "Gamma", "low", "max");
const d = listed("other", "d-1", "Delta");
const x = listed("later", "x-1", "Xi", "high");
const alpha = { provider: "acme", model: "a-1", effort: "high" };

const ready = Effect.gen(function* () {
  const pico = yield* picoDouble;
  yield* pico.listModels([a, b, c, d]);
  yield* pico.switchOf(s1, alpha);
  return pico;
});

const hint = "↑↓ model · ←→ effort · ↵ select";

describe("the chip", () => {
  it.effect(
    "has a chevron, and a magnifier in the search field of the open picker, each hidden from assistive technology",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* show(pico);
        const icons = () => [...window.element.querySelectorAll("svg")];
        expect(icons().map((icon) => icon.parentElement?.tagName)).toStrictEqual(["BUTTON"]);
        yield* window.open;
        expect(icons().map((icon) => icon.parentElement?.tagName)).toStrictEqual(["BUTTON", "DIV"]);
        expect(icons().map((icon) => icon.getAttribute("aria-hidden"))).toStrictEqual([
          "true",
          "true",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the name and effort of the session's model, the same in a window opened while pico is stopped, and nothing while the device holds no model of the session",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* Effect.scoped(Effect.map(show(pico), (shown) => shown.chip()));
        expect(window).toBe("Alpha One · High");

        yield* pico.disconnect;
        const restarted = yield* Effect.scoped(
          Effect.map(show(pico), (shown) => [
            shown.chip(),
            shown.find("button").getAttribute("aria-label"),
          ]),
        );
        expect(restarted).toStrictEqual(["Alpha One · High", "Model: Alpha One · High"]);
        expect((yield* show(pico, s2)).chip()).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "follows a switch another client makes in its session and none in another, also to a model of a provider that became ready since the list was read",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* show(pico);
        yield* pico.switchOf(s2, { provider: "acme", model: "b-1", effort: "low" });
        yield* idle;
        expect(window.chip()).toBe("Alpha One · High");
        yield* pico.switchOf(s1, { provider: "other", model: "d-1" });
        yield* idle;
        expect(window.chip()).toBe("Delta");

        yield* pico.listModels([a, b, c, d, x]);
        yield* pico.switchOf(s1, { provider: "later", model: "x-1", effort: "high" });
        yield* idle;
        expect(window.chip()).toBe("Xi · High");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the id of a model that is not listed, and the picker still switches from it",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        yield* pico.switchOf(s1, { provider: "gone", model: "old-1", effort: "medium" });
        const window = yield* show(pico);
        expect(window.chip()).toBe("old-1 · Medium");
        yield* window.open;
        expect(window.lines()[1]).toBe(">  Alpha One, Medium effort");
        yield* window.press("Enter");
        expect(window.chip()).toBe("Alpha One · Medium");
      }).pipe(Effect.scoped),
  );
});

describe("the model of a session pico does not have", () => {
  const w = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");
  const s3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3");
  const s4 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T4");
  const alphaLow = { provider: "acme", model: "a-1", effort: "low" };

  it.effect(
    "is chosen in its draft without a call to pico, from a chip that asks for one while there is none, and each new draft starts with it",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        yield* pico.drafts.begin(s3, w);
        const window = yield* show(pico, s3);
        expect([window.chip(), window.find("button").getAttribute("aria-label")]).toStrictEqual([
          "Select model",
          "Select model",
        ]);
        yield* window.open;
        expect(window.lines()).toStrictEqual([
          "acme",
          ">  Alpha One, no effort chosen",
          "   Beta One, no effort chosen",
          "other",
          "   Gamma, no effort chosen",
          "   Delta",
        ]);
        yield* window.press("Enter");
        expect(window.hint()).toBe("Pick an effort for Alpha One.");
        yield* window.press("ArrowRight");
        yield* window.press("Enter");
        expect(window.chip()).toBe("Alpha One · Low");
        expect((yield* pico.drafts.of(s3)).start?.model).toStrictEqual(alphaLow);
        expect(pico.asked).toStrictEqual([]);
        expect((yield* pico.drafts.begin(s4, w)).start?.model).toStrictEqual(alphaLow);
      }).pipe(Effect.scoped),
  );

  it.effect("stays in the chip of a tab that still has the id the draft moved from", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      yield* pico.drafts.begin(s3, w);
      yield* pico.drafts.update(s3, (draft) => ({
        ...draft,
        start: draft.start === null ? null : { ...draft.start, model: alphaLow },
      }));
      const window = yield* show(pico, s3);
      expect(window.chip()).toBe("Alpha One · Low");
      yield* pico.drafts.move(s3, s4);
      yield* idle;
      expect(window.chip()).toBe("Alpha One · Low");
    }).pipe(Effect.scoped),
  );

  it.effect("is the one last switched to in a session pico has, but not one pico refused", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      const window = yield* show(pico);
      yield* window.open;
      yield* pico.refuseNext("acme is down");
      yield* window.click(window.row("Beta"));
      expect((yield* pico.drafts.begin(s3, w)).start?.model).toBeNull();
      yield* window.open;
      yield* window.click(window.row("Beta"));
      const beta = { provider: "acme", model: "b-1", effort: "high" };
      expect(pico.asked).toHaveLength(2);
      expect((yield* pico.drafts.begin(s4, w)).start?.model).toStrictEqual(beta);
      expect((yield* pico.drafts.of(s1)).start).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("is the session's own from the moment pico has it", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      yield* pico.drafts.begin(s2, w);
      yield* pico.drafts.update(s2, (draft) => ({
        ...draft,
        start: { workspace: w, model: alphaLow },
      }));
      const window = yield* show(pico, s2);
      expect(window.chip()).toBe("Alpha One · Low");
      yield* pico.switchOf(s2, { provider: "other", model: "d-1" });
      yield* idle;
      expect(window.chip()).toBe("Alpha One · Low");
      yield* pico.drafts.update(s2, (draft) => ({ ...draft, start: null, text: "more" }));
      yield* idle;
      expect(window.chip()).toBe("Delta");
      yield* window.open;
      expect(window.lines()).toContain(">* Delta");
      yield* window.click(window.row("Alpha"));
      yield* window.click(window.find('[aria-label="Effort High"]'));
      expect(pico.asked).toStrictEqual([{ session: s2, model: alpha }]);
    }).pipe(Effect.scoped),
  );
});

describe("the picker", () => {
  it.effect(
    "opens on the session's model with the search focused and every ready model under its provider, and Escape closes it, keeps the model and focuses the chip",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* show(pico);
        yield* window.open;
        expect(window.lines()).toStrictEqual([
          "acme",
          ">* Alpha One, High effort",
          "   Beta One, High effort",
          "other",
          "   Gamma, no effort chosen",
          "   Delta",
        ]);
        expect(window.hint()).toBe(hint);
        expect(window.focused()).toBe("Search models");
        expect(pico.lists).toStrictEqual([{ ready: true }, { ready: true }]);
        expect(yield* window.press("Escape")).toBe(true);
        expect([window.isOpen(), window.focused(), pico.asked]).toStrictEqual([
          false,
          "Model: Alpha One · High",
          [],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "finds the models whose name or id holds every word, starts at the first of them, and says when there is none",
    () =>
      Effect.gen(function* () {
        const window = yield* show(yield* ready);
        yield* window.open;
        yield* window.press("ArrowDown");
        yield* window.type("ONE 1");
        expect(window.lines()).toStrictEqual([
          "acme",
          ">* Alpha One, High effort",
          "   Beta One, High effort",
        ]);
        yield* window.type(" one  b-");
        expect(window.lines()).toStrictEqual(["acme", ">  Beta One, High effort"]);
        yield* window.type("one gamma");
        expect(window.lines()).toStrictEqual(["No matching models"]);
        expect(yield* window.press("Enter")).toBe(true);
        expect([window.isOpen(), window.submitted()]).toStrictEqual([true, "0"]);

        yield* window.press("Escape");
        yield* window.open;
        expect(window.lines()).toHaveLength(6);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "tells two models of one provider with the same name apart by their ids, also while a search leaves only one of them, and shows no id elsewhere",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const dated = listed("acme", "b-1-20251001", "Beta One", "low", "medium", "high");
        const elsewhere = listed("other", "b-1", "Beta One", "low", "medium", "high");
        yield* pico.listModels([a, b, dated, elsewhere]);
        const window = yield* show(pico);
        yield* window.open;
        expect(window.lines()).toStrictEqual([
          "acme",
          ">* Alpha One, High effort",
          "   Beta One b-1, High effort",
          "   Beta One b-1-20251001, High effort",
          "other",
          "   Beta One, High effort",
        ]);
        expect(
          ["Beta One b-1,", "Beta One b-1-20251001", "Alpha One"].map(
            (name) => window.row(name).querySelector("bdi")?.textContent,
          ),
        ).toStrictEqual(["b-1", "b-1-20251001", undefined]);
        yield* window.type("2025");
        expect(window.lines()).toStrictEqual(["acme", ">  Beta One b-1-20251001, High effort"]);
        yield* window.press("Enter");
        expect(pico.asked.map(({ model }) => model.model)).toStrictEqual(["b-1-20251001"]);
        expect(window.chip()).toBe("Beta One · High");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves through the rows with Up and Down and around the ends, changes the active row's effort with Left and Right up to the last, and switches to it on Enter",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* show(pico);
        const active = () => window.lines().find((line) => line?.startsWith(">"));
        yield* window.open;
        yield* window.press("ArrowUp");
        expect(active()).toBe(">  Delta");
        expect(yield* window.press("ArrowRight")).toBe(false);
        yield* window.press("ArrowDown");
        yield* window.press("ArrowDown");
        expect(active()).toBe(">  Beta One, High effort");
        yield* window.press("ArrowRight");
        expect(active()).toBe(">  Beta One, High effort");
        for (const level of ["Medium", "Low", "Low"]) {
          expect(yield* window.press("ArrowLeft")).toBe(true);
          expect(active()).toBe(`>  Beta One, ${level} effort`);
        }
        yield* window.press("ArrowRight");
        yield* window.press("Enter");
        expect(pico.asked).toStrictEqual([
          { session: s1, model: { provider: "acme", model: "b-1", effort: "medium" } },
        ]);
        expect([window.isOpen(), window.chip(), window.focused()]).toStrictEqual([
          false,
          "Beta One · Medium",
          "Model: Beta One · Medium",
        ]);
        expect(window.submitted()).toBe("0");

        yield* window.open;
        yield* window.press("ArrowUp");
        expect(active()).toBe(">  Alpha One, Medium effort");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves Left and Right with a modifier to the text cursor, and every key to an input method that composes text",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* show(pico);
        yield* window.open;
        const before = window.lines();
        for (const modifier of ["shiftKey", "altKey", "metaKey", "ctrlKey"])
          for (const key of ["ArrowLeft", "ArrowRight"])
            expect(yield* window.press(key, { [modifier]: true })).toBe(false);
        for (const key of ["ArrowDown", "ArrowLeft", "Enter", "Escape"])
          expect(yield* window.press(key, { isComposing: true })).toBe(false);
        expect(window.lines()).toStrictEqual(before);
        expect(pico.asked).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("switches to a model whose provider and id are empty strings", () =>
    Effect.gen(function* () {
      const pico = yield* picoDouble;
      yield* pico.listModels([listed("", "", "Blank"), a]);
      yield* pico.switchOf(s1, alpha);
      const window = yield* show(pico);
      yield* window.open;
      yield* window.click(window.row("Blank"));
      expect(pico.asked).toStrictEqual([{ session: s1, model: { provider: "", model: "" } }]);
      expect(window.isOpen()).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("switches only the effort on a click on another one in the session's own row", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      const window = yield* show(pico);
      yield* window.open;
      const pressed = [...window.row("Alpha One").querySelectorAll("button")].map((button) => [
        button.textContent,
        button.getAttribute("aria-label"),
        button.getAttribute("aria-pressed"),
      ]);
      expect(pressed).toStrictEqual([
        ["Low", "Effort Low", "false"],
        ["Med", "Effort Medium", "false"],
        ["High", "Effort High", "true"],
      ]);
      yield* window.click(window.find('[aria-label="Effort Low"]'));
      expect(pico.asked).toStrictEqual([{ session: s1, model: { ...alpha, effort: "low" } }]);
      expect([window.isOpen(), window.chip()]).toStrictEqual([false, "Alpha One · Low"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "asks for an effort before it switches to a model that lacks the session's, and switches at once to one that takes none",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* show(pico);
        yield* window.open;
        yield* window.click(window.row("Gamma"));
        expect(window.hint()).toBe("Gamma has no High effort. Pick one to switch.");
        expect(window.lines()).toContain(">  Gamma, no effort chosen");
        expect(pico.asked).toStrictEqual([]);
        yield* window.press("ArrowDown");
        expect(window.hint()).toBe(hint);
        yield* window.click(window.row("Gamma"));
        yield* window.click(window.find('[aria-label="Effort Max"]'));
        expect(window.chip()).toBe("Gamma · Max");

        yield* window.open;
        yield* window.click(window.row("Delta"));
        expect([window.isOpen(), window.chip()]).toStrictEqual([false, "Delta"]);
        expect(pico.asked.at(-1)).toStrictEqual({
          session: s1,
          model: { provider: "other", model: "d-1" },
        });

        yield* window.open;
        yield* window.click(window.row("Gamma"));
        expect(window.hint()).toBe("Pick an effort for Gamma.");
        yield* window.press("ArrowLeft");
        yield* window.press("Enter");
        expect(window.chip()).toBe("Gamma · Max");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "makes the row under the pointer active, and a click elsewhere or focus that leaves closes the picker without taking the focus back",
    () =>
      Effect.gen(function* () {
        const window = yield* show(yield* ready);
        yield* window.open;
        yield* window.point(window.row("Beta One"));
        expect(window.lines()).toContain(">  Beta One, High effort");
        const field = window.find("textarea");
        yield* window.pressOn(field);
        expect(window.isOpen()).toBe(false);
        expect(window.focused()).not.toBe("Model: Alpha One · High");

        yield* window.open;
        field.focus();
        yield* idle;
        expect([window.isOpen(), window.focused()]).toStrictEqual([false, "Message"]);

        yield* window.open;
        yield* window.pressOn(window.find('[aria-haspopup="dialog"]'));
        expect(window.isOpen()).toBe(true);
        yield* window.open;
        expect([window.isOpen(), window.focused()]).toStrictEqual([
          false,
          "Model: Alpha One · High",
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("the list of models", () => {
  it.effect(
    "is shown as the window holds it and read again each time the picker opens, with the active row on the same model",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        yield* Effect.gen(function* () {
          const window = yield* show(pico);
          yield* pico.listModels([x, a, b, c, d]);
          yield* pico.listing.close;
          yield* window.open;
          expect(window.lines()).toHaveLength(6);
          yield* window.press("ArrowDown");
          yield* pico.listing.open;
          yield* idle;
          expect(window.lines()).toStrictEqual([
            "later",
            "   Xi, High effort",
            "acme",
            " * Alpha One, High effort",
            ">  Beta One, High effort",
            "other",
            "   Gamma, no effort chosen",
            "   Delta",
          ]);
        }).pipe(Effect.scoped);

        yield* pico.disconnect;
        const restarted = yield* show(pico);
        yield* restarted.open;
        expect(restarted.lines()).toHaveLength(8);
      }).pipe(Effect.scoped),
  );

  it.effect("says that it loads, and that no model is ready", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      yield* pico.listModels([]);
      yield* pico.listing.close;
      const window = yield* show(pico);
      yield* window.open;
      expect(window.lines()).toStrictEqual(["Loading models…"]);
      yield* pico.listing.open;
      yield* idle;
      expect(window.lines()).toStrictEqual(["No models available"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "says that it needs pico while pico is stopped and none is held, and lists the models within a second of pico being back",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        yield* pico.disconnect;
        const window = yield* show(pico);
        yield* window.open;
        expect(window.lines()).toStrictEqual(["Models available when connected to pico"]);
        yield* pico.reconnect;
        yield* TestClock.adjust("1 second");
        yield* idle;
        expect(window.lines()).toHaveLength(6);
        expect(window.chip()).toBe("Alpha One · High");
        yield* TestClock.adjust("1 minute");
        expect(pico.lists).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect("says why it could not be read, and is read again when the picker opens again", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      yield* pico.listModels({ _tag: "Failed", message: "a provider is broken" });
      const window = yield* show(pico);
      yield* window.open;
      expect(window.lines()).toStrictEqual([
        "The models could not be loaded: a provider is broken",
      ]);
      yield* window.press("Escape");
      yield* pico.listModels([a]);
      yield* window.open;
      expect(window.lines()).toStrictEqual(["acme", ">* Alpha One, High effort"]);
    }).pipe(Effect.scoped),
  );
});

describe("a switch", () => {
  it.effect("that fails keeps the model and says why until the picker opens again", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      const window = yield* show(pico);
      const pickBeta = Effect.gen(function* () {
        yield* window.open;
        expect(window.problem()).toBeNull();
        yield* window.click(window.row("Beta One"));
      });
      const failed = (why: string) => [
        false,
        "Alpha One · High",
        `The model could not be changed: ${why}`,
      ];
      const seen = () => [window.isOpen(), window.chip(), window.problem()];

      yield* pico.refuseNext("acme does not list b-1");
      yield* pickBeta;
      expect(seen()).toStrictEqual(failed("acme does not list b-1"));
      yield* pico.refuseNext("NoSession");
      yield* pickBeta;
      expect(seen()).toStrictEqual(failed(`no session ${s1}`));
      yield* pico.disconnect;
      yield* pickBeta;
      expect(seen()).toStrictEqual(failed("pico is not connected"));
      yield* pico.reconnect;
      yield* pickBeta;
      expect(seen()).toStrictEqual([false, "Beta One · High", null]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reaches pico after the one chosen before it, shows once pico stored it, and takes away the reason the one before it failed",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        const window = yield* show(pico);
        yield* pico.switching.close;
        yield* pico.refuseNext("acme does not list b-1");
        for (const name of ["Beta One", "Delta"]) {
          yield* window.open;
          yield* window.click(window.row(name));
        }
        expect(window.chip()).toBe("Alpha One · High");
        expect(pico.asked.map(({ model }) => model.model)).toStrictEqual(["b-1"]);
        yield* pico.switching.open;
        yield* idle;
        expect(pico.asked.map(({ model }) => model.model)).toStrictEqual(["b-1", "d-1"]);
        expect([window.chip(), window.problem()]).toStrictEqual(["Delta", null]);
      }).pipe(Effect.scoped),
  );

  it.effect("is stored also when its panel closes while pico still checks the model", () =>
    Effect.gen(function* () {
      const pico = yield* ready;
      const window = yield* show(pico);
      yield* pico.switching.close;
      yield* window.open;
      yield* window.click(window.row("Beta One"));
      yield* window.goTo(null);
      expect(window.chip()).toBeNull();
      yield* pico.switching.open;
      yield* idle;
      yield* window.goTo(s1);
      expect(window.chip()).toBe("Beta One · High");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "that waits for another one reaches pico also when its panel closes, in the order of the choices, before one made in the session's next panel and beside one in another session",
    () =>
      Effect.gen(function* () {
        const pico = yield* ready;
        yield* pico.switchOf(s2, alpha);
        const window = yield* show(pico);
        const pick = (name: string) =>
          Effect.andThen(
            window.open,
            Effect.suspend(() => window.click(window.row(name))),
          );
        const asked = () => pico.asked.map(({ session, model }) => [session, model.model]);
        yield* pico.switching.close;
        yield* pick("Beta One");
        yield* pick("Delta");
        expect(asked()).toStrictEqual([[s1, "b-1"]]);
        yield* window.goTo(s2);
        yield* pick("Beta One");
        expect(asked()).toStrictEqual([
          [s1, "b-1"],
          [s2, "b-1"],
        ]);
        yield* window.goTo(s1);
        yield* pick("Beta One");
        expect(window.chip()).toBe("Alpha One · High");
        yield* pico.switching.open;
        yield* idle;
        expect(asked()).toStrictEqual([
          [s1, "b-1"],
          [s2, "b-1"],
          [s1, "d-1"],
          [s1, "b-1"],
        ]);
        expect(window.chip()).toBe("Beta One · High");
      }).pipe(Effect.scoped),
  );
});
