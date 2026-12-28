// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { DaemonFailed } from "@usepico/ui/client";
import { Plugins, Settings, SettingsUi } from "@usepico/settings-ui/api";
import settingsUi from "@usepico/settings-ui/ui";
import {
  countKept,
  followTitle,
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
  "pico/automation",
  "retentionDays",
  "Days to keep executions",
  Schema.Int,
  90,
);
const address = setting("pico/relay", "url", "Address", Schema.NullOr(Schema.String), null);
const models = plugin("pico/models");
const fold = plugin("pico/fold");
const waitingFold = plugin("pico/fold", [], { enabled: false, enabledAtStart: true });

const switchOf = (page: Page, name: string) =>
  page.all("input[role=switch]").find((each) => each.getAttribute("aria-label") === name) as
    | HTMLInputElement
    | undefined;

const value = (page: Page, key: string) => (page.field(key) as HTMLInputElement | undefined)?.value;

// The two tabs of one window, over one pico, with the title each tab shows.
const window = (pico: ReturnType<typeof picoDouble>) =>
  Effect.gen(function* () {
    const settings = yield* open(pico.layer, "settings");
    const plugins = yield* open(pico.layer, "plugins");
    const titles = {
      settings: yield* followTitle("settings"),
      plugins: yield* followTitle("plugins"),
    };
    yield* wait("1 second");
    return { settings, plugins, titles };
  });

describe("Settings and Plugins as two tabs", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it("are two Features the + menu offers by the names Settings and Plugins, in that order, and no sidebar", () => {
    expect(SettingsUi.features).toStrictEqual([Settings, Plugins]);
    expect(settingsUi.tabs).toStrictEqual([Settings, Plugins]);
    expect(settingsUi.sidebars).toStrictEqual([]);
    expect(settingsUi.titles.map(({ key, menu }) => [key, menu])).toStrictEqual([
      [Settings.key, "Settings"],
      [Plugins.key, "Plugins"],
    ]);
  });

  it.effect("each show one page and no page switcher, in an element of their own", () =>
    Effect.gen(function* () {
      const { settings, plugins } = yield* window(picoDouble([retention], [models, fold]));
      expect(settings.all('[role="tablist"], [role="tab"]')).toStrictEqual([]);
      expect(plugins.all('[role="tablist"], [role="tab"]')).toStrictEqual([]);
      expect(settings.texts("h2")).toStrictEqual(["pico/automation"]);
      expect(plugins.texts("h2")).toStrictEqual(["pico's"]);
      const ids = (page: Page) => [
        page.one("[data-settings-ui]")?.getAttribute("data-settings-ui"),
        ...page.all("[id]").map((each) => each.id),
      ];
      expect(ids(settings).filter((id) => ids(plugins).includes(id))).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keep the changes made in both without waiting between, count their own, and mark their own title",
    () =>
      Effect.gen(function* () {
        const { settings, plugins, titles } = yield* window(
          picoDouble([retention], [models, fold]),
        );
        expect([titles.settings.now(), titles.plugins.now()]).toStrictEqual([
          "Settings",
          "Plugins",
        ]);
        const input = settings.field(retention.key) as HTMLInputElement;
        input.value = "30";
        input.dispatchEvent(new (globalThis as never as { Event: typeof Event }).Event("input"));
        const box = switchOf(plugins, "pico/fold") as HTMLInputElement;
        box.checked = false;
        box.dispatchEvent(new (globalThis as never as { Event: typeof Event }).Event("change"));
        yield* settled();
        expect(value(settings, retention.key)).toBe("30");
        expect(switchOf(plugins, "pico/fold")?.checked).toBe(false);
        expect([settings.bar(), plugins.bar()]).toStrictEqual([
          "1 unsaved change",
          "1 unsaved change",
        ]);
        expect([titles.settings.now(), titles.plugins.now()]).toStrictEqual([
          "● Settings",
          "● Plugins",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "clear the mark of a tab by Save, and leave the other tab's change and mark alone",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [models, fold]);
        const { settings, plugins, titles } = yield* window(pico);
        yield* settings.type(settings.field(retention.key), "30");
        yield* plugins.toggle(switchOf(plugins, "pico/fold"));

        yield* settings.click(settings.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([{ set: { [retention.key]: 30 }, reset: [] }]);
        expect([titles.settings.now(), titles.plugins.now()]).toStrictEqual([
          "Settings",
          "● Plugins",
        ]);
        expect(switchOf(plugins, "pico/fold")?.checked).toBe(false);
        expect(plugins.bar()).toBe("1 unsaved change");

        yield* settings.type(settings.field(retention.key), "45");
        yield* plugins.click(plugins.field("bar:main"));
        expect(pico.state.switchCalls).toStrictEqual([{ [fold.package]: false }]);
        expect([titles.settings.now(), titles.plugins.now()]).toStrictEqual([
          "● Settings",
          "Plugins",
        ]);
        expect(value(settings, retention.key)).toBe("45");
        expect(settings.bar()).toBe("1 unsaved change");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "clear the mark by Discard, by Undo, and by a value typed back to the saved one, each in its own tab",
    () =>
      Effect.gen(function* () {
        const { settings, plugins, titles } = yield* window(
          picoDouble([retention, address], [models, fold]),
        );
        yield* plugins.toggle(switchOf(plugins, "pico/fold"));
        yield* settings.type(settings.field(retention.key), "30");
        yield* settings.type(settings.field(retention.key), "90");
        expect(titles.settings.now()).toBe("Settings");
        expect(titles.plugins.now()).toBe("● Plugins");

        yield* settings.type(settings.field(address.key), "wss://x");
        expect(titles.settings.now()).toBe("● Settings");
        yield* settings.click(settings.byText("button", "Discard"));
        expect(titles.settings.now()).toBe("Settings");
        expect(titles.plugins.now()).toBe("● Plugins");
        expect(globalThis.document.activeElement).toBe(settings.one("[data-settings-ui]"));

        yield* settings.type(settings.field(address.key), "wss://x");
        yield* settings.click(settings.one('button[aria-label^="Undo"]'));
        expect(titles.settings.now()).toBe("Settings");
        expect(titles.plugins.now()).toBe("● Plugins");

        yield* plugins.click(plugins.byText("button", "Discard"));
        expect(titles.plugins.now()).toBe("Plugins");
        expect(globalThis.document.activeElement).toBe(plugins.one("[data-settings-ui]"));
      }).pipe(Effect.scoped),
  );

  it.effect("show both changes, marked, after a reload, before pico has answered", () =>
    Effect.gen(function* () {
      leaveUnsaved({
        drafts: { [retention.key]: { t: "text", text: "7" } },
        chosen: { [fold.package]: false },
      });
      const pico = picoDouble([retention], [models, fold]);
      const settings = yield* open(pico.layer, "settings");
      const plugins = yield* open(pico.layer, "plugins");
      const titles = {
        settings: yield* followTitle("settings"),
        plugins: yield* followTitle("plugins"),
      };
      expect(titles.settings.seen).toStrictEqual(["● Settings"]);
      expect(titles.plugins.seen).toStrictEqual(["● Plugins"]);
      yield* wait("1 second");
      expect(value(settings, retention.key)).toBe("7");
      expect(switchOf(plugins, "pico/fold")?.checked).toBe(false);
      expect([settings.bar(), plugins.bar()]).toStrictEqual([
        "1 unsaved change",
        "1 unsaved change",
      ]);
      expect([titles.settings.now(), titles.plugins.now()]).toStrictEqual([
        "● Settings",
        "● Plugins",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("stay marked, and count what the window holds, while pico is not connected", () =>
    Effect.gen(function* () {
      leaveUnsaved({
        drafts: { [retention.key]: { t: "text", text: "7" } },
        chosen: { [fold.package]: false },
      });
      const pico = picoDouble([retention], [models, fold]);
      pico.state.connected = false;
      const { settings, plugins, titles } = yield* window(pico);
      expect([settings.bar(), plugins.bar()]).toStrictEqual([
        "pico is not connected. 1 unsaved change stays here.",
        "pico is not connected. 1 unsaved change stays here.",
      ]);
      expect([titles.settings.now(), titles.plugins.now()]).toStrictEqual([
        "● Settings",
        "● Plugins",
      ]);
      expect(settings.byText("button", "Review")).toBeUndefined();
      expect(plugins.byText("button", "Review")).toBeUndefined();
      yield* settings.click(settings.byText("button", "Discard"));
      expect([settings.barState(), titles.settings.now(), titles.plugins.now()]).toStrictEqual([
        "NotConnected",
        "Settings",
        "● Plugins",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("keep a draft typed back to the saved value unmarked through a reload", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention]);
      yield* Effect.gen(function* () {
        const settings = yield* open(pico.layer);
        yield* wait("1 second");
        yield* settings.type(settings.field(retention.key), "30");
        yield* settings.type(settings.field(retention.key), "90");
      }).pipe(Effect.scoped);
      const again = yield* open(pico.layer);
      const title = yield* followTitle("settings");
      expect(title.seen).toStrictEqual(["Settings"]);
      yield* wait("1 second");
      expect(again.barState()).toBe("Clean");
      expect(title.now()).toBe("Settings");
    }).pipe(Effect.scoped),
  );

  it.effect("keep a switch of a Plugins tab that was closed and opened again", () =>
    Effect.gen(function* () {
      const pico = picoDouble([], [models, fold]);
      yield* Effect.gen(function* () {
        const plugins = yield* open(pico.layer, "plugins");
        yield* wait("1 second");
        yield* plugins.toggle(switchOf(plugins, "pico/fold"));
      }).pipe(Effect.scoped);
      const again = yield* open(pico.layer, "plugins");
      yield* wait("1 second");
      expect(switchOf(again, "pico/fold")?.checked).toBe(false);
      expect(again.bar()).toBe("1 unsaved change");
    }).pipe(Effect.scoped),
  );

  it.effect("save with Control+S only in the tab that has the focus", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention], [models, fold]);
      const { settings, plugins } = yield* window(pico);
      yield* settings.type(settings.field(retention.key), "30");
      yield* plugins.toggle(switchOf(plugins, "pico/fold"));
      yield* settings.press(settings.field(retention.key), { key: "s", ctrlKey: true });
      expect(pico.state.saves).toHaveLength(1);
      expect(pico.state.switchCalls).toStrictEqual([]);
      yield* plugins.press(switchOf(plugins, "pico/fold"), { key: "s", metaKey: true });
      expect(pico.state.switchCalls).toStrictEqual([{ [fold.package]: false }]);
      expect(pico.state.saves).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("put the focus of a refused save on the bad field of the tab that saved", () =>
    Effect.gen(function* () {
      const { settings, plugins } = yield* window(picoDouble([retention], [models, fold]));
      yield* plugins.toggle(switchOf(plugins, "pico/fold"));
      yield* settings.type(settings.field(retention.key), "");
      yield* settings.click(settings.field("bar:main"));
      expect(globalThis.document.activeElement).toBe(settings.field(retention.key));
      expect(plugins.one("[data-settings-ui]")?.contains(globalThis.document.activeElement)).toBe(
        false,
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "say that Plugins cannot read pico.toml, keep counting the change it held there, and let Settings save",
    () =>
      Effect.gen(function* () {
        leaveUnsaved({ chosen: { [fold.package]: false } });
        const pico = picoDouble([retention], [models, fold]);
        pico.state.unreadable = "line 3";
        const { settings, plugins, titles } = yield* window(pico);
        expect(plugins.text()).toContain("pico cannot read pico.toml");
        expect(plugins.text()).toContain("line 3");
        expect([plugins.barState(), titles.plugins.now()]).toStrictEqual(["Unsaved", "● Plugins"]);
        expect(settings.text()).not.toContain("pico cannot read pico.toml");
        yield* settings.type(settings.field(retention.key), "30");
        yield* settings.click(settings.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([{ set: { [retention.key]: 30 }, reset: [] }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keep the count the window last measured, in the bar and in the title, while pico fails to list the settings",
    () =>
      Effect.gen(function* () {
        leaveUnsaved({ drafts: { [retention.key]: { t: "text", text: "7" } } });
        const pico = picoDouble([retention], [models, fold]);
        pico.state.listAnswer = () => Effect.fail({ _tag: "Failed", message: "timed out" });
        const { settings, titles } = yield* window(pico);
        expect([settings.bar(), titles.settings.now()]).toStrictEqual([
          "1 unsaved change",
          "● Settings",
        ]);
        expect(countKept("settings")).toBe(1);
        pico.state.listAnswer = undefined;
        yield* wait("2 seconds");
        expect([settings.bar(), titles.settings.now()]).toStrictEqual([
          "1 unsaved change",
          "● Settings",
        ]);
        expect(countKept("settings")).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "offer neither Review nor a Save that works while pico has not listed the settings the changes are measured against",
    () =>
      Effect.gen(function* () {
        leaveUnsaved({ drafts: { [retention.key]: { t: "text", text: "7" } } });
        const pico = picoDouble([retention], [models, fold]);
        pico.state.listAnswer = () =>
          Effect.andThen(Effect.sleep("5 seconds"), Effect.succeed([retention]));
        const { settings } = yield* window(pico);
        expect(settings.bar()).toBe("1 unsaved change");
        expect(settings.byText("button", "Review")).toBeUndefined();
        expect(settings.byText("button", "Discard")).toBeDefined();
        expect(settings.field("bar:main")?.getAttribute("aria-disabled")).toBe("true");
        yield* settings.click(settings.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([]);
        yield* wait("12 seconds");
        expect(settings.byText("button", "Review")).toBeDefined();
        expect(settings.field("bar:main")?.getAttribute("aria-disabled")).toBe("false");
      }).pipe(Effect.scoped),
  );

  it.effect("keep what each of two Settings tabs typed, and mark the title", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention, address]);
      const first = yield* open(pico.layer);
      const second = yield* open(pico.layer);
      const titles = [yield* followTitle("settings")];
      yield* wait("1 second");
      yield* first.type(first.field(retention.key), "30");
      yield* second.type(second.field(address.key), "wss://x");
      yield* settled();
      yield* wait("2 seconds");
      for (const page of [first, second]) {
        expect(value(page, retention.key)).toBe("30");
        expect(value(page, address.key)).toBe("wss://x");
        expect(page.bar()).toBe("2 unsaved changes");
      }
      expect(titles[0]?.now()).toBe("● Settings");
    }).pipe(Effect.scoped),
  );

  it.effect("let Plugins save while pico fails to list the settings", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention], [models, fold]);
      pico.state.listAnswer = () => Effect.fail({ _tag: "Failed", message: "timed out" });
      const { settings, plugins } = yield* window(pico);
      expect(settings.text()).toContain("timed out");
      yield* plugins.toggle(switchOf(plugins, "pico/fold"));
      yield* plugins.click(plugins.field("bar:main"));
      expect(pico.state.switchCalls).toStrictEqual([{ [fold.package]: false }]);
    }).pipe(Effect.scoped),
  );
});

describe("the restart that both tabs share", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it.effect(
    "is offered in both tabs once a plugin is saved off, and one restart applies both, keeping the unsaved change of the tab that did not press it, until both say that pico is back",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [models, fold]);
        const { settings, plugins } = yield* window(pico);
        yield* plugins.toggle(switchOf(plugins, "pico/fold"));
        yield* plugins.click(plugins.field("bar:main"));
        yield* wait("2 seconds");
        for (const page of [settings, plugins]) {
          expect(page.bar()).toBe("1 change applies after a restart.");
          expect(page.field("bar:main")?.textContent).toBe("Restart pico");
        }

        yield* plugins.toggle(switchOf(plugins, "pico/models"));
        yield* settings.click(settings.field("bar:main"));
        expect(pico.state.restarts).toBe(1);
        expect(settings.bar()).toBe("Restarting. Running sessions pick up where they were.");
        expect(plugins.bar()).toBe("Restarting. 1 unsaved change stays here.");

        pico.state.connected = false;
        yield* wait("2 seconds");
        pico.state.plugins = pico.state.plugins.map((one) => ({
          ...one,
          enabledAtStart: one.enabled,
        }));
        pico.state.connected = true;
        yield* wait("1 second");
        expect(settings.bar()).toBe("pico is back.");
        expect(plugins.bar()).toBe("pico is back. 1 unsaved change.");

        yield* wait("20 seconds");
        expect([settings.barState(), plugins.barState()]).toStrictEqual(["Clean", "Unsaved"]);
        expect(switchOf(plugins, "pico/fold")?.checked).toBe(false);
        expect(switchOf(plugins, "pico/models")?.checked).toBe(false);
        expect(pico.state.plugins.find((one) => one.name === "pico/fold")?.enabled).toBe(false);
        expect(pico.state.plugins.find((one) => one.name === "pico/models")?.enabled).toBe(true);
        expect(pico.state.restarts).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends in the tab that did not press Restart pico as soon as the restart fails, and lets it save",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [waitingFold, models]);
        pico.state.restartAnswer = () =>
          Effect.andThen(
            Effect.sleep("2 seconds"),
            Effect.fail<DaemonFailed>({ _tag: "Failed", message: "no" }),
          );
        const { settings, plugins } = yield* window(pico);
        yield* settings.type(settings.field(retention.key), "30");
        yield* plugins.click(plugins.field("bar:main"));
        expect(settings.bar()).toBe("Restarting. 1 unsaved change stays here.");
        yield* wait("3 seconds");
        expect(plugins.bar()).toBe("pico did not restart. no");
        expect(settings.bar()).toBe("pico did not restart. Press Restart pico to try again.");
        yield* settings.click(settings.field("bar:main"));
        expect(pico.state.saves).toStrictEqual([{ set: { [retention.key]: 30 }, reset: [] }]);
      }).pipe(Effect.scoped),
  );

  it.effect("is begun again by a tab after one that failed, in the other tab too", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention], [waitingFold, models]);
      pico.state.restartAnswer = () => Effect.fail({ _tag: "Failed", message: "no" });
      const { settings, plugins } = yield* window(pico);
      yield* plugins.click(plugins.field("bar:main"));
      yield* wait("1 second");
      pico.state.restartAnswer = () => Effect.succeed({ _tag: "Restarting" });
      yield* plugins.click(plugins.field("bar:main"));
      expect([settings.barState(), plugins.barState()]).toStrictEqual(["Restarting", "Restarting"]);
    }).pipe(Effect.scoped),
  );

  it.effect("is not shown as failed to a tab opened after one that failed", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention], [waitingFold, models]);
      pico.state.restartAnswer = () => Effect.fail({ _tag: "Failed", message: "no" });
      const first = yield* open(pico.layer, "plugins");
      yield* wait("1 second");
      yield* first.click(first.field("bar:main"));
      yield* wait("1 second");
      const late = yield* open(pico.layer, "settings");
      expect(late.barState()).not.toBe("Restarting");
    }).pipe(Effect.scoped),
  );

  it.effect("is given up on by both tabs when pico does not come back", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention], [waitingFold, models]);
      const { settings, plugins } = yield* window(pico);
      yield* plugins.click(plugins.field("bar:main"));
      expect(settings.barState()).toBe("Restarting");
      pico.state.connected = false;
      yield* wait("70 seconds");
      expect([settings.bar(), plugins.bar()]).toStrictEqual([
        "pico is not connected.",
        "pico is not connected.",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is not called a failure by the other tab when one gives up waiting while pico is away",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [waitingFold, models]);
        const { settings, plugins } = yield* window(pico);
        yield* plugins.click(plugins.field("bar:main"));
        pico.state.connected = false;
        yield* wait("70 seconds");
        pico.state.plugins = pico.state.plugins.map((one) => ({
          ...one,
          enabledAtStart: one.enabled,
        }));
        pico.state.connected = true;
        yield* wait("6 seconds");
        for (const page of [settings, plugins]) expect(page.bar()).not.toContain("did not restart");
      }).pipe(Effect.scoped),
  );

  it.effect("is shown by a tab opened while it goes on", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention], [waitingFold, models]);
      const first = yield* open(pico.layer, "plugins");
      yield* wait("1 second");
      yield* first.click(first.field("bar:main"));
      const late = yield* open(pico.layer, "settings");
      expect(late.barState()).toBe("Restarting");
    }).pipe(Effect.scoped),
  );
});

describe("two Settings tabs that count differently", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it.effect("write their counts to the record only when their own count moves", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention, address], []);
      const first = yield* open(pico.layer, "settings");
      yield* wait("1 second");
      yield* first.type(first.field(retention.key), "30");
      yield* first.type(first.field(retention.key), "90");
      yield* first.type(first.field(address.key), "wss://x");
      pico.state.connected = false;
      yield* wait("5 seconds");
      yield* open(pico.layer, "settings");
      let written = 0;
      const count = () => {
        written += 1;
      };
      globalThis.addEventListener("pico/settings-ui/unsaved-changed", count);
      yield* wait("10 seconds");
      globalThis.removeEventListener("pico/settings-ui/unsaved-changed", count);
      expect(written).toBeLessThanOrEqual(2);
    }).pipe(Effect.scoped),
  );

  it.effect("keep the first tab clean when a second tab opens while pico is gone", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention, address], []);
      const first = yield* open(pico.layer, "settings");
      const title = yield* followTitle("settings");
      yield* wait("1 second");
      yield* first.type(first.field(retention.key), "30");
      yield* first.type(first.field(retention.key), "90");
      pico.state.connected = false;
      yield* wait("5 seconds");
      const second = yield* open(pico.layer, "settings");
      yield* wait("2 seconds");
      expect(title.now()).toBe("Settings");
      for (const page of [first, second]) expect(page.bar()).not.toContain("unsaved change");
      expect(countKept("settings")).toBe(0);
    }).pipe(Effect.scoped),
  );

  it.effect("count one change, not two, after a reload while pico is gone", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention, address], []);
      const first = yield* open(pico.layer, "settings");
      yield* wait("1 second");
      yield* first.type(first.field(retention.key), "30");
      yield* first.type(first.field(retention.key), "90");
      yield* first.type(first.field(address.key), "wss://x");
      pico.state.connected = false;
      yield* wait("5 seconds");
      const reloaded = yield* open(pico.layer, "settings");
      yield* wait("2 seconds");
      expect(reloaded.bar()).toContain("1 unsaved change");
      expect(countKept("settings")).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("are not told by an old refused save that a restart they gave up on failed", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention], [waitingFold, models]);
      const { settings, plugins } = yield* window(pico);
      yield* settings.type(settings.field(retention.key), "30");
      pico.state.saveAnswer = () =>
        Effect.succeed({
          _tag: "Refused",
          problems: [{ key: retention.key, path: [], message: "Use 1 day or more." }],
        });
      yield* settings.click(settings.field("bar:main"));
      expect(settings.bar()).toContain("Nothing was saved");
      yield* plugins.click(plugins.field("bar:main"));
      pico.state.connected = false;
      yield* wait("30 seconds");
      const late = yield* open(pico.layer, "plugins");
      yield* wait("40 seconds");
      pico.state.plugins = pico.state.plugins.map((one) => ({
        ...one,
        enabledAtStart: one.enabled,
      }));
      pico.state.connected = true;
      yield* wait("6 seconds");
      expect(late.bar()).not.toContain("did not restart");
    }).pipe(Effect.scoped),
  );

  it.effect("recount a held change against the rows once pico lists them", () =>
    Effect.gen(function* () {
      leaveUnsaved({
        drafts: {
          [retention.key]: { t: "text", text: "90" },
          [address.key]: { t: "text", text: "wss://x" },
        },
      });
      const pico = picoDouble([retention, address], []);
      const page = yield* open(pico.layer, "settings");
      yield* wait("2 seconds");
      expect(page.bar()).toBe("1 unsaved change");
      expect(countKept("settings")).toBe(1);
    }).pipe(Effect.scoped),
  );

  it.effect("clear the count with Discard while pico has not listed the settings", () =>
    Effect.gen(function* () {
      leaveUnsaved({ drafts: { [retention.key]: { t: "text", text: "7" } } });
      const pico = picoDouble([retention], []);
      pico.state.listAnswer = () => Effect.fail({ _tag: "Failed", message: "timed out" });
      const page = yield* open(pico.layer, "settings");
      const title = yield* followTitle("settings");
      yield* wait("1 second");
      yield* page.click(page.byText("button", "Discard"));
      expect([page.barState(), title.now()]).toStrictEqual(["Clean", "Settings"]);
      expect(countKept("settings")).toBeUndefined();
    }).pipe(Effect.scoped),
  );

  it.effect("take the count of another tab's change before pico has listed the settings", () =>
    Effect.gen(function* () {
      const pico = picoDouble([retention], []);
      const first = yield* open(pico.layer, "settings");
      yield* wait("1 second");
      pico.state.listAnswer = () =>
        Effect.andThen(Effect.sleep("30 seconds"), Effect.succeed([retention]));
      const second = yield* open(pico.layer, "settings");
      yield* first.type(first.field(retention.key), "30");
      yield* wait("2 seconds");
      expect(second.bar()).toBe("1 unsaved change");
    }).pipe(Effect.scoped),
  );
});
