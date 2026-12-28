// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  leaveUnsaved,
  open,
  type Page,
  picoDouble,
  plugin,
  setting,
  settled,
  wait,
} from "../test/settings-ui.ts";

const retention = setting(
  "pico/retention",
  "executionsDays",
  "Days to keep executions",
  Schema.Int,
  90,
);
const tags = setting("acme/notes", "tags", "Tags", Schema.Array(Schema.String), ["a"]);
const address = setting("pico/relay", "url", "Address", Schema.NullOr(Schema.String), null);

const models = plugin("pico/models");
const fold = plugin("pico/fold");
const plugins = [models, fold];

const mount = (pico: ReturnType<typeof picoDouble>, tab: "settings" | "plugins" = "settings") =>
  Effect.gen(function* () {
    const page = yield* open(pico.layer, tab);
    yield* wait("1 second");
    return page;
  });

const value = (page: Page, key: string) => (page.field(key) as HTMLInputElement | undefined)?.value;

const switchOf = (page: Page, name: string) =>
  page.all("input[role=switch]").find((each) => each.getAttribute("aria-label") === name) as
    | HTMLInputElement
    | undefined;

const pending = <A>(answer: A) => {
  const held = { release: () => {} };
  const run = () =>
    Effect.callback<A>((resume) => {
      held.release = () => resume(Effect.succeed(answer));
    });
  return { held, run };
};

describe("changes that are not saved yet", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it.effect("are one state for every Settings tab of the window, kept at once by the edit", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention, tags, address]);
      const first = yield* mount(pico);
      const second = yield* mount(pico);
      const input = first.field(retention.key) as HTMLInputElement;
      input.value = "30";
      input.dispatchEvent(
        new (globalThis as never as { Event: typeof Event }).Event("input", { bubbles: true }),
      );
      expect(globalThis.sessionStorage.getItem("pico/settings-ui/settings")).toContain("30");
      yield* settled();
      expect(value(second, retention.key)).toBe("30");
      yield* second.type(second.field(address.key), "wss://x");
      expect(value(first, address.key)).toBe("wss://x");
      expect(value(first, retention.key)).toBe("30");
      expect(first.bar()).toBe("2 unsaved changes");
      expect(second.bar()).toBe("2 unsaved changes");
      yield* first.click(first.field("bar:main"));
      yield* settled();
      yield* second.click(second.field(`${tags.key}#add`));
      expect(globalThis.document.activeElement?.closest("[data-settings-ui]")).toBe(
        second.one("[data-settings-ui]"),
      );
      yield* first.click(first.field(`${tags.key}#add`));
      expect(first.all(`[data-field^="${tags.key}#"]`).length).toBeGreaterThan(0);
      expect(first.one("[data-settings-ui]")?.getAttribute("tabindex")).toBe("-1");
      expect(globalThis.document.activeElement?.closest("[data-settings-ui]")).toBe(
        first.one("[data-settings-ui]"),
      );
      expect(
        first
          .all("[id]")
          .map((each) => each.id)
          .filter((id) => second.element.querySelector(`[id="${id}"]`) !== null),
      ).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "of a row that read as the saved value stop being a change once another device saves a new value, and one typed on the way is left alone",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention]);
        const page = yield* mount(pico);
        yield* page.type(page.field(retention.key), "91");
        yield* page.type(page.field(retention.key), "90");
        yield* pico.savedElsewhere({ [retention.key]: 60 });
        yield* settled();
        expect(value(page, retention.key)).toBe("60");
        expect(page.barState()).toBe("Clean");
        yield* page.type(page.field(retention.key), "60.");
        yield* pico.savedElsewhere({ [retention.key]: 60 });
        yield* settled();
        expect(value(page, retention.key)).toBe("60.");
        yield* page.type(page.field(retention.key), "70");
        yield* pico.savedElsewhere({ [retention.key]: 65 });
        yield* settled();
        expect(value(page, retention.key)).toBe("70");
        expect(page.bar()).toBe("1 unsaved change");
      }).pipe(Effect.scoped),
  );

  it.effect("keep the last choice of a plugin flipped again while its save is out", () =>
    Effect.gen(function* () {
      const pico = picoDouble([], plugins);
      const answer = pending({ _tag: "Switched" } as const);
      pico.state.switchAnswer = answer.run;
      const page = yield* mount(pico, "plugins");
      yield* page.toggle(switchOf(page, "pico/fold"));
      yield* page.click(page.field("bar:main"));
      expect(page.barState()).toBe("Saving");
      yield* page.toggle(switchOf(page, "pico/fold"));
      expect(page.barState()).toBe("Saving");
      answer.held.release();
      yield* settled();
      expect(switchOf(page, "pico/fold")?.checked).toBe(true);
      expect(page.bar()).toBe("1 unsaved change");
    }).pipe(Effect.scoped),
  );

  it.effect("keep Undo of a plugin and of a setting pressed while the save is out", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention], plugins);
      const sent = pending({ _tag: "Switched" } as const);
      pico.state.switchAnswer = sent.run;
      const page = yield* mount(pico, "plugins");
      const settingsTab = yield* mount(pico);
      yield* page.toggle(switchOf(page, "pico/fold"));
      yield* page.click(page.field("bar:main"));
      yield* page.click(page.field("bar:review"));
      yield* page.click(page.one('ul[aria-label="Unsaved changes"] button[aria-label^="Undo"]'));
      expect(switchOf(page, "pico/fold")?.checked).toBe(true);
      sent.held.release();
      yield* settled();
      expect(switchOf(page, "pico/fold")?.checked).toBe(true);
      expect(page.bar()).toBe("1 unsaved change");

      const saving = pending({ _tag: "Saved" } as const);
      pico.state.saveAnswer = saving.run;
      yield* settingsTab.type(settingsTab.field(retention.key), "30");
      yield* settingsTab.click(settingsTab.field("bar:main"));
      yield* settingsTab.click(settingsTab.one('button[aria-label^="Undo"]'));
      expect(value(settingsTab, retention.key)).toBe("90");
      saving.held.release();
      yield* settled();
      expect(value(settingsTab, retention.key)).toBe("90");
      expect(settingsTab.bar()).toBe("1 unsaved change");
      expect(page.bar()).toBe("1 unsaved change");
    }).pipe(Effect.scoped),
  );

  it.effect("keep Reset to default pressed on another row while the save is out", () =>
    Effect.gen(function* () {
      const elsewhere = { ...address, default: null, value: "wss://old" };
      const pico = picoDouble([retention, elsewhere]);
      const saving = pending({ _tag: "Saved" } as const);
      pico.state.saveAnswer = saving.run;
      const page = yield* mount(pico);
      yield* page.type(page.field(retention.key), "30");
      yield* page.click(page.field("bar:main"));
      yield* page.click(page.byText("button", "Reset"));
      saving.held.release();
      yield* settled();
      expect(value(page, address.key)).toBe("");
      expect(page.bar()).toBe("1 unsaved change");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keep Undo of a setting pressed while the save is out when pico's list of the new value answers first, or after",
    () =>
      Effect.gen(function* () {
        for (const first of ["list", "save"] as const) {
          globalThis.sessionStorage.clear();
          const pico = picoDouble([retention]);
          const saving = pending({ _tag: "Saved" } as const);
          pico.state.saveAnswer = saving.run;
          const page = yield* mount(pico);
          yield* page.type(page.field(retention.key), "30");
          yield* page.click(page.field("bar:main"));
          yield* page.click(page.one('button[aria-label^="Undo"]'));
          if (first === "list") {
            yield* pico.savedElsewhere({ [retention.key]: 30 });
            yield* settled();
            expect(value(page, retention.key)).toBe("90");
          }
          saving.held.release();
          yield* settled();
          expect(value(page, retention.key)).toBe("90");
          expect(page.bar()).toBe("1 unsaved change");
        }
      }).pipe(Effect.scoped),
  );

  it.effect("keep a value typed back to the old one while the save is out", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention]);
      const saving = pending({ _tag: "Saved" } as const);
      pico.state.saveAnswer = saving.run;
      const page = yield* mount(pico);
      yield* page.type(page.field(retention.key), "30");
      yield* page.click(page.field("bar:main"));
      yield* page.type(page.field(retention.key), "90");
      yield* pico.savedElsewhere({ [retention.key]: 30 });
      yield* settled();
      saving.held.release();
      yield* settled();
      expect(value(page, retention.key)).toBe("90");
      expect(page.bar()).toBe("1 unsaved change");
    }).pipe(Effect.scoped),
  );

  const turnedOffAgain = (
    answer: { readonly _tag: "Switched" } | { readonly _tag: "Refused"; readonly message: string },
    bar: string,
  ) =>
    Effect.gen(function* () {
      const pico = picoDouble([], plugins);
      const sent = pending(answer);
      pico.state.switchAnswer = sent.run;
      const page = yield* mount(pico, "plugins");
      yield* page.toggle(switchOf(page, "pico/fold"));
      yield* page.click(page.field("bar:main"));
      yield* page.toggle(switchOf(page, "pico/fold"));
      yield* page.toggle(switchOf(page, "pico/fold"));
      expect(switchOf(page, "pico/fold")?.checked).toBe(false);
      sent.held.release();
      yield* settled();
      expect(switchOf(page, "pico/fold")?.checked).toBe(false);
      expect(page.bar()).toBe(bar);
    }).pipe(Effect.scoped);

  it.effect("keep a plugin turned off again while its save is out", () =>
    turnedOffAgain({ _tag: "Switched" }, "1 change applies after a restart."),
  );

  it.effect("keep a plugin turned off again while its save is out, when pico refuses it", () =>
    turnedOffAgain(
      { _tag: "Refused", message: "pico.toml is busy" },
      "Nothing was saved. pico.toml is busy",
    ),
  );

  it.effect("survive pico.toml that cannot be read for a moment", () =>
    Effect.gen(function* () {
      const pico = picoDouble([], plugins);
      const page = yield* mount(pico, "plugins");
      yield* page.toggle(switchOf(page, "pico/fold"));
      pico.state.unreadable = "line 3";
      yield* wait("2 seconds");
      expect(page.text()).toContain("pico cannot read pico.toml");
      pico.state.unreadable = null;
      yield* wait("2 seconds");
      expect(switchOf(page, "pico/fold")?.checked).toBe(false);
      expect(page.bar()).toBe("1 unsaved change");
    }).pipe(Effect.scoped),
  );
});

describe("a restart of pico", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  const waitingFold = plugin("pico/fold", [], { enabled: false, enabledAtStart: true });

  it.effect(
    "says that pico is back while changes are unsaved, and still offers Review, Discard and Save",
    () =>
      Effect.gen(function* () {
        leaveUnsaved({
          drafts: { [retention.key]: { t: "text", text: "7" } },
          restart: "gone",
        });
        const page = yield* open(picoDouble([retention], plugins).layer);
        expect(page.bar()).toBe("pico is back. 1 unsaved change.");
        expect(page.all("[data-bar] button").map((each) => each.textContent)).toStrictEqual([
          "Review",
          "Discard",
          "Save",
        ]);
        expect(page.field("bar:main")?.getAttribute("aria-disabled")).toBe("false");
        yield* wait("2 seconds");
        expect(page.bar()).toBe("1 unsaved change");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not say pico is back when it never went away and still has the changes waiting, and ends",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([], [waitingFold, models]);
        const page = yield* mount(pico, "plugins");
        yield* page.click(page.field("bar:main"));
        expect(page.bar()).toBe("Restarting. Running sessions pick up where they were.");
        yield* wait("14 seconds");
        expect(page.bar()).not.toBe("pico is back.");
        yield* wait("3 seconds");
        expect(page.bar()).toBe("pico did not restart. Press Restart pico to try again.");
        expect(page.field("bar:main")?.textContent).toBe("Restart pico");
      }).pipe(Effect.scoped),
  );

  it.effect("is back once what waited for it is applied, also when no poll saw pico gone", () =>
    Effect.gen(function* () {
      const pico = picoDouble([], [waitingFold, models]);
      const page = yield* mount(pico, "plugins");
      yield* page.click(page.field("bar:main"));
      expect(page.bar()).toContain("Restarting");
      pico.state.plugins = pico.state.plugins.map((one) => ({
        ...one,
        enabledAtStart: one.enabled,
      }));
      yield* wait("2 seconds");
      expect(page.bar()).toBe("pico is back.");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "does not say pico is back while pico.toml cannot be read to tell what still waits",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([], [waitingFold, models]);
        const page = yield* mount(pico, "plugins");
        yield* page.click(page.field("bar:main"));
        pico.state.plugins = pico.state.plugins.map((one) => ({
          ...one,
          enabledAtStart: one.enabled,
        }));
        pico.state.unreadable = "line 3";
        yield* wait("3 seconds");
        expect(page.bar()).toContain("Restarting");
        pico.state.unreadable = null;
        yield* wait("1 second");
        expect(page.bar()).toBe("pico is back.");
      }).pipe(Effect.scoped),
  );

  it.effect("keeps for a reload that the restart was asked for, and that pico was seen gone", () =>
    Effect.gen(function* () {
      const pico = picoDouble([], [waitingFold, models]);
      const page = yield* mount(pico, "plugins");
      const kept = () =>
        JSON.parse(globalThis.sessionStorage.getItem("pico/settings-ui/restart") ?? "{}").restart;
      yield* page.click(page.field("bar:main"));
      expect(kept()).toBe("asked");
      pico.state.connected = false;
      yield* wait("2 seconds");
      expect(kept()).toBe("gone");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "does not say pico is back after a reload right after Restart, while the old pico still waits, and does once it was seen gone",
    () =>
      Effect.gen(function* () {
        leaveUnsaved({ restart: "asked" });
        const pico = picoDouble([], [waitingFold, models]);
        const page = yield* open(pico.layer);
        yield* wait("3 seconds");
        expect(page.bar()).toContain("Restarting");
        pico.state.connected = false;
        yield* wait("2 seconds");
        pico.state.connected = true;
        yield* wait("1 second");
        expect(page.bar()).toBe("pico is back.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "stops saying it restarts when pico does not come back, and says it is not connected",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([], [waitingFold, models]);
        const page = yield* mount(pico, "plugins");
        yield* page.click(page.field("bar:main"));
        pico.state.connected = false;
        yield* wait("30 seconds");
        expect(page.bar()).toContain("Restarting");
        yield* wait("40 seconds");
        expect(page.bar()).toBe("pico is not connected.");
      }).pipe(Effect.scoped),
  );
});

describe("the rows", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it.effect("are asked for again when the call that lists them fails, until pico answers", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention]);
      pico.state.listAnswer = () => Effect.fail({ _tag: "Failed", message: "timed out" });
      const page = yield* open(pico.layer);
      yield* wait("1 second");
      expect(page.text()).toContain("timed out");
      pico.state.listAnswer = undefined;
      yield* wait("3 seconds");
      expect(value(page, retention.key)).toBe("90");
      pico.state.listAnswer = () => Effect.fail({ _tag: "Failed", message: "timed out" });
      yield* pico.savedElsewhere({ [retention.key]: 60 });
      yield* wait("1 second");
      pico.state.listAnswer = undefined;
      yield* wait("3 seconds");
      expect(value(page, retention.key)).toBe("60");
    }).pipe(Effect.scoped),
  );
});

describe("Discard", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it.effect("is not offered while the save of the page is out", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention]);
      const saving = pending({ _tag: "Saved" } as const);
      pico.state.saveAnswer = saving.run;
      const page = yield* mount(pico);
      yield* page.type(page.field(retention.key), "30");
      expect(page.byText("[data-bar] button", "Discard")).toBeDefined();
      yield* page.click(page.field("bar:main"));
      expect(page.barState()).toBe("Saving");
      expect(page.byText("[data-bar] button", "Discard")).toBeUndefined();
      saving.held.release();
      yield* settled();
    }).pipe(Effect.scoped),
  );
});
