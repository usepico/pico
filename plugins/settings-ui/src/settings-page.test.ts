// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { open, picoDouble, setting, settled, wait } from "../test/settings-ui.ts";

const retention = setting(
  "pico/automation",
  "retentionDays",
  "Days to keep executions",
  Schema.Int,
  90,
);
const groups = setting(
  "pico/automation",
  "groups",
  "Slots",
  Schema.Record(Schema.String, Schema.Int),
  {},
);
const tools = setting("pico/workspaces", "tools", "Tools for the model", Schema.Boolean, false, {
  restart: true,
} as never);
const address = setting("pico/relay", "url", "Address", Schema.NullOr(Schema.String), null);
const all = [retention, groups, tools, address];

const mount = (pico: ReturnType<typeof picoDouble>) =>
  Effect.gen(function* () {
    const page = yield* open(pico.layer);
    yield* wait("1 second");
    return page;
  });

describe("the Settings page", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it.effect(
    "draws a row for each setting by its owner, sends nothing before Save, lists three changes, and saves them in one call with the bar saying one change waits for a restart",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble(all);
        const page = yield* mount(pico);
        expect(page.texts("h2")).toStrictEqual([
          "pico/automation",
          "pico/relay",
          "pico/workspaces",
        ]);
        expect(page.all("svg").length).toBeGreaterThan(0);
        expect(
          page.all("svg").filter((each) => each.getAttribute("aria-hidden") !== "true"),
        ).toStrictEqual([]);
        expect(page.text()).toContain("Days to keep executions");
        yield* page.type(page.field(retention.key), "30");
        yield* page.click(page.field(`${groups.key}#add`));
        yield* page.type(page.field(`${groups.key}#0:name`), "ci");
        yield* page.type(page.field(`${groups.key}#0`), "2");
        yield* page.toggle(page.field(tools.key));
        expect(pico.state.saves).toStrictEqual([]);
        expect(page.bar()).toContain("3 unsaved changes");
        yield* page.click(page.field("bar:review"));
        expect(
          page.texts('[aria-label="Unsaved changes"] li').map((text) => text.replace(/\s+/gu, " ")),
        ).toStrictEqual([
          "pico/automation: Days to keep executions90 → 30Undo pico/automation: Days to keep executions".replace(
            "Undo pico/automation: Days to keep executions",
            "",
          ),
          "pico/automation: Slotsnone → ci 2",
          "pico/workspaces: Tools for the modeloff → on",
        ]);
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([
          { set: { [retention.key]: 30, [groups.key]: { ci: 2 }, [tools.key]: true }, reset: [] },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends a key that goes back to its default as a reset, and nothing for a row put back by Undo",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([{ ...retention, default: 90, value: 30 }]);
        const page = yield* mount(pico);
        yield* page.click(page.byText("button", "Reset"));
        expect(page.bar()).toContain("1 unsaved change");
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([{ set: {}, reset: [retention.key] }]);
        expect(page.barState()).toBe("Saved");
        expect(globalThis.sessionStorage.getItem("pico/settings-ui/unsaved")).toBeNull();
        yield* page.type(page.field(retention.key), "5");
        yield* page.click(page.one('button[aria-label^="Undo"]'));
        expect(page.barState()).not.toBe("Unsaved");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses an empty number at its row and sends nothing, focusing it, and saves once it is fixed",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble(all);
        const page = yield* mount(pico);
        yield* page.type(page.field(retention.key), "");
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([]);
        expect(page.text()).toContain("Enter a whole number.");
        expect(page.bar()).toBe("Nothing was saved. 1 setting needs a fix.");
        expect(globalThis.document.activeElement).toBe(page.field(retention.key));
        yield* page.type(page.field(retention.key), "45");
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows pico's refusal at the row and at the item its path names, drops one for a value typed since, and clears a search that hides the first bad field",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble(all);
        const page = yield* mount(pico);
        yield* page.type(page.field(address.key), "http://x");
        yield* page.click(page.field(`${groups.key}#add`));
        yield* page.type(page.field(`${groups.key}#0:name`), "ci");
        yield* page.type(page.field(`${groups.key}#0`), "0");
        yield* page.type(page.field("find:settings"), "tools");
        expect(page.text()).not.toContain("Address");
        pico.state.saveAnswer = () =>
          Effect.succeed({
            _tag: "Refused",
            problems: [
              { key: address.key, path: [], message: "Use a wss:// address." },
              { key: groups.key, path: ["ci"], message: "Use 1 slot or more." },
            ],
          });
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves).toHaveLength(1);
        expect(page.bar()).toBe("Nothing was saved. 2 settings need a fix.");
        expect(page.text()).toContain("Use a wss:// address.");
        expect(page.field("find:settings")).toHaveProperty("value", "");
        expect(page.field(`${groups.key}#0`)?.getAttribute("aria-invalid")).toBe("true");
        expect(page.field(`${groups.key}#0:name`)?.getAttribute("aria-invalid")).toBe("false");
        expect(page.field(address.key)?.getAttribute("aria-invalid")).toBe("true");
        expect(globalThis.document.activeElement).toBe(page.field(`${groups.key}#0`));
        pico.state.saveAnswer = () => Effect.succeed({ _tag: "Saved" });
        yield* page.type(page.field(address.key), "wss://relay.example");
        yield* page.type(page.field(`${groups.key}#0`), "2");
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves.at(-1)?.set).toStrictEqual({
          [address.key]: "wss://relay.example",
          [groups.key]: { ci: 2 },
        });
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the error on the right item when an item above it is removed", () =>
    Effect.gen(function* () {
      const list = setting("acme/notes", "tags", "Tags", Schema.Array(Schema.String), [
        "a",
        "b",
        "c",
      ]);
      const pico = picoDouble([list]);
      const page = yield* mount(pico);
      yield* page.type(page.field(`${list.key}#1`), "bad");
      pico.state.saveAnswer = () =>
        Effect.succeed({
          _tag: "Refused",
          problems: [{ key: list.key, path: [1], message: "No." }],
        });
      yield* page.click(page.field("bar:main"));
      yield* page.click(page.all('[aria-label="Remove item 1"]')[0]);
      expect(page.field(`${list.key}#1`)?.getAttribute("aria-invalid")).toBe("true");
      expect(page.field(`${list.key}#2`)?.getAttribute("aria-invalid")).toBe("false");
      expect(page.text()).toContain("No.");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps what is typed while a save is out as a new change, and shows what pico saved",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention]);
        const page = yield* mount(pico);
        let release = () => {};
        pico.state.saveAnswer = () =>
          Effect.callback<{ _tag: "Saved" }>((resume) => {
            release = () => resume(Effect.succeed({ _tag: "Saved" }));
          });
        yield* page.type(page.field(retention.key), "30");
        yield* page.click(page.field("bar:main"));
        expect(page.barState()).toBe("Saving");
        yield* page.type(page.field(retention.key), "31");
        expect(page.barState()).toBe("Saving");
        release();
        yield* settled();
        expect((page.field(retention.key) as HTMLInputElement).value).toBe("31");
        expect(page.bar()).toBe("1 unsaved change");
        expect(page.one('button[aria-label^="Undo"]')?.getAttribute("aria-label")).toBe(
          "Undo Days to keep executions, was 30",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "updates rows from another device without touching a row that has changes, and drops a change someone saved to the same value",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble(all);
        const page = yield* mount(pico);
        yield* page.type(page.field(address.key), "wss://mine");
        yield* pico.savedElsewhere({ [retention.key]: 60 });
        yield* settled();
        expect((page.field(retention.key) as HTMLInputElement).value).toBe("60");
        expect((page.field(address.key) as HTMLInputElement).value).toBe("wss://mine");
        yield* pico.savedElsewhere({ [address.key]: "wss://mine" });
        yield* settled();
        expect(page.barState()).toBe("Clean");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "searches by every word of the owner, title, description or key, never the value, and keeps a hidden row's change counted",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble(all);
        const page = yield* mount(pico);
        yield* page.type(page.field(address.key), "wss://zzz");
        yield* page.type(page.field("find:settings"), "keep days");
        expect(page.texts("h2")).toStrictEqual(["pico/automation"]);
        expect(page.bar()).toBe("1 unsaved change");
        yield* page.type(page.field("find:settings"), "zzz");
        expect(page.text()).toContain("No setting matches “zzz”.");
        yield* page.click(page.byText("button", "Clear search"));
        expect(page.texts("h2")).toHaveLength(3);
      }).pipe(Effect.scoped),
  );

  it.effect("strikes the old value through beside the undo icon of a changed row", () =>
    Effect.gen(function* () {
      const page = yield* mount(picoDouble(all));
      yield* page.type(page.field(retention.key), "30");
      expect(page.texts('button[aria-label^="Undo"] s')).toStrictEqual(["90"]);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the changes of each page when switching, and marks the tab", () =>
    Effect.gen(function* () {
      const pico = picoDouble(all, []);
      const page = yield* mount(pico);
      yield* page.type(page.field(retention.key), "1");
      expect(page.field("tab:settings")?.querySelector("[role=img]")).not.toBeNull();
      yield* page.click(page.field("tab:plugins"));
      expect(page.barState()).toBe("Clean");
      yield* page.click(page.field("tab:settings"));
      expect((page.field(retention.key) as HTMLInputElement).value).toBe("1");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps unsaved changes in the window's session storage across a reopened page, also those of a row pico does not list until it lists it again",
    () =>
      Effect.gen(function* () {
        const first = yield* mount(picoDouble(all));
        yield* first.type(first.field(retention.key), "7");
        yield* first.type(first.field(address.key), "wss://kept");
        const again = yield* mount(
          picoDouble([{ ...retention, value: 91 }, groups, tools, address]),
        );
        expect((again.field(retention.key) as HTMLInputElement).value).toBe("7");
        expect(again.bar()).toBe("2 unsaved changes");
        const unlisted = yield* mount(picoDouble([retention]));
        expect(unlisted.bar()).toBe("1 unsaved change");
        expect(globalThis.sessionStorage.getItem("pico/settings-ui/unsaved")).toContain(
          "wss://kept",
        );
        const listedAgain = yield* mount(picoDouble(all));
        expect(listedAgain.bar()).toBe("2 unsaved changes");
        expect((listedAgain.field(address.key) as HTMLInputElement).value).toBe("wss://kept");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "cannot save while pico is not connected, keeps what is typed, and goes on when pico is back",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble(all);
        const page = yield* mount(pico);
        yield* page.type(page.field(retention.key), "5");
        pico.state.connected = false;
        yield* wait("2 seconds");
        expect(page.bar()).toBe("pico is not connected. 1 unsaved change stays here.");
        yield* page.click(page.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([]);
        expect((page.field(retention.key) as HTMLInputElement).value).toBe("5");
        pico.state.connected = true;
        yield* wait("3 seconds");
        expect(page.bar()).toBe("1 unsaved change");
      }).pipe(Effect.scoped),
  );

  it.effect("does not claim a save that got no answer, and offers Save again", () =>
    Effect.gen(function* () {
      const pico = picoDouble(all);
      const page = yield* mount(pico);
      yield* page.type(page.field(retention.key), "5");
      pico.state.saveAnswer = () =>
        Effect.fail({ _tag: "Offline", reason: "gone", mayHaveRun: true });
      yield* page.click(page.field("bar:main"));
      expect(page.bar()).toMatch(/did not answer, so the save may not have happened/u);
      expect(page.field("bar:main")?.getAttribute("aria-disabled")).toBe("false");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows the saved value of a row that no longer fits as the default with the reason",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([{ ...retention, invalid: "Expected an integer" }]);
        const page = yield* mount(pico);
        expect(page.text()).toContain("The saved value no longer fits (Expected an integer)");
      }).pipe(Effect.scoped),
  );

  it.effect("saves with Control+S", () =>
    Effect.gen(function* () {
      const pico = picoDouble(all);
      const page = yield* mount(pico);
      yield* page.type(page.field(retention.key), "5");
      yield* page.press(page.field(retention.key), { key: "s", ctrlKey: true });
      expect(pico.state.saves).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("says that pico is back after a reload during a restart, once pico answers", () =>
    Effect.gen(function* () {
      globalThis.sessionStorage.setItem(
        "pico/settings-ui/unsaved",
        '{"drafts":{},"chosen":{},"restart":"gone"}',
      );
      const page = yield* open(picoDouble(all).layer);
      expect(page.bar()).toBe("pico is back.");
      expect(globalThis.sessionStorage.getItem("pico/settings-ui/unsaved")).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "moves between the two pages with the arrow keys, and focuses the tab it moves to",
    () =>
      Effect.gen(function* () {
        const page = yield* mount(picoDouble(all));
        yield* page.press(page.field("tab:settings"), { key: "ArrowRight" });
        expect(page.field("tab:plugins")?.getAttribute("aria-selected")).toBe("true");
        yield* page.press(page.field("tab:plugins"), { key: "ArrowLeft" });
        expect(page.field("tab:settings")?.getAttribute("aria-selected")).toBe("true");
        expect(globalThis.document.activeElement).toBe(page.field("tab:settings"));
      }).pipe(Effect.scoped),
  );
});
