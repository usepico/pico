// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { open, type Page, picoDouble, plugin, wait } from "../test/settings-ui.ts";

const transcript = plugin("pico/transcript");
const models = plugin("pico/models");
const loop = plugin("pico/loop", ["pico/transcript", "pico/models"]);
const aside = plugin("pico/aside", ["pico/loop"]);
const fold = plugin("pico/fold", ["pico/transcript"]);
const ui = plugin("pico/ui");
const settings = plugin("pico/settings");
const server = plugin("pico/server");
const self = plugin("pico/settings-ui", ["pico/ui", "pico/settings", "pico/daemon"]);
const daemon = plugin("pico/daemon");
const notes = plugin("acme/notes", ["pico/loop"]);
const all = [transcript, models, loop, aside, fold, ui, settings, server, self, daemon, notes];

const mount = (pico: ReturnType<typeof picoDouble>) =>
  Effect.gen(function* () {
    const page = yield* open(pico.layer, "plugins");
    yield* wait("1 second");
    return page;
  });

const switchOf = (page: Page, name: string) =>
  page.all("input[role=switch]").find((each) => each.getAttribute("aria-label") === name);

describe("the Plugins page", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it.effect(
    "lists the user's plugins, pico's and the ones the page needs, the last without a switch",
    () =>
      Effect.gen(function* () {
        const page = yield* mount(picoDouble([], all));
        expect(page.texts("h2")).toStrictEqual(["Yours", "pico's", "Needed by this page"]);
        expect(page.all("input[role=switch]")).toHaveLength(6);
        for (const name of [
          "pico/ui",
          "pico/settings",
          "pico/server",
          "pico/settings-ui",
          "pico/daemon",
        ])
          expect(switchOf(page, name)).toBeUndefined();
        expect(page.text()).toContain("Always on");
        expect(page.text()).toContain("You can turn it off in pico.toml.");
        expect(page.text()).toContain(models.description);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "turns off what needs a plugin with it: names them on the rows, counts them in the bar and in Review, and brings them back with Undo",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([], all);
        const page = yield* mount(pico);
        yield* page.toggle(switchOf(page, "pico/models"));
        expect(page.bar()).toBe("1 unsaved change, 3 more off");
        expect(page.text()).toContain(
          "pico/loop, pico/aside and acme/notes stop with it"
            .replace("pico/loop, pico/aside and acme/notes", "3 more plugins")
            .replace(" stop with it", " stop with it"),
        );
        expect(page.text()).toContain("Off while pico/models is off.");
        expect(pico.state.switchCalls).toStrictEqual([]);
        yield* page.click(page.field("bar:review"));
        const lines = page
          .texts('[aria-label="Unsaved changes"] li')
          .map((text) => text.replace(/\s+/gu, " "));
        expect(lines[0]).toContain("on → off");
        expect(lines[1]).toBe("Also offpico/loop, pico/aside, acme/notes");
        yield* page.click(
          page.one('[aria-label="Unsaved changes"] button[aria-label="Undo pico/models"]'),
        );
        expect(page.barState()).toBe("Clean");
        expect(page.text()).not.toContain("Off while");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "saves only the plugins that changed, then offers the restart, which asks pico and says when it is back",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([], all);
        const page = yield* mount(pico);
        yield* page.toggle(switchOf(page, "pico/fold"));
        yield* page.click(page.field("bar:main"));
        expect(pico.state.switchCalls).toStrictEqual([{ [fold.package]: false }]);
        expect(page.barState()).toBe("Waiting");
        yield* wait("2 seconds");
        pico.state.plugins = pico.state.plugins.map((one) => (one === fold ? one : one));
        expect(page.bar()).toBe("1 change applies after a restart.");
        expect(page.field("bar:main")?.textContent).toBe("Restart pico");
        yield* page.click(page.field("bar:main"));
        expect(pico.state.restarts).toBe(1);
        expect(page.bar()).toBe("Restarting. Running sessions pick up where they were.");
        pico.state.connected = false;
        yield* wait("2 seconds");
        pico.state.plugins = pico.state.plugins.map((one) => ({
          ...one,
          enabledAtStart: one.enabled,
        }));
        pico.state.connected = true;
        yield* wait("1 second");
        expect(page.bar()).toBe("pico is back.");
        yield* wait("3 seconds");
        expect(page.barState()).toBe("Clean");
      }).pipe(Effect.scoped),
  );

  it.effect("forgets a flip that goes back to what pico.toml chooses", () =>
    Effect.gen(function* () {
      const page = yield* mount(picoDouble([], all));
      yield* page.toggle(switchOf(page, "pico/fold"));
      expect(globalThis.sessionStorage.getItem("pico/settings-ui/plugins")).toContain(fold.package);
      yield* page.toggle(switchOf(page, "pico/fold"));
      expect(page.barState()).toBe("Clean");
      expect(globalThis.sessionStorage.getItem("pico/settings-ui/plugins")).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("offers no restart after a plugin is saved off and on again", () =>
    Effect.gen(function* () {
      const pico = picoDouble([], all);
      const page = yield* mount(pico);
      yield* page.toggle(switchOf(page, "pico/fold"));
      yield* page.click(page.field("bar:main"));
      yield* wait("2 seconds");
      yield* page.toggle(switchOf(page, "pico/fold"));
      yield* page.click(page.field("bar:main"));
      yield* wait("3 seconds");
      expect(page.barState()).toBe("Clean");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the change and shows pico's message when pico refuses to switch", () =>
    Effect.gen(function* () {
      const pico = picoDouble([], all);
      const page = yield* mount(pico);
      pico.state.switchAnswer = () =>
        Effect.succeed({
          _tag: "Refused",
          message: 'cannot change enabled for "@usepico/fold"; edit the file by hand',
        });
      yield* page.toggle(switchOf(page, "pico/fold"));
      yield* page.click(page.field("bar:main"));
      expect(page.bar()).toBe(
        'Nothing was saved. cannot change enabled for "@usepico/fold"; edit the file by hand',
      );
      expect((switchOf(page, "pico/fold") as HTMLInputElement).checked).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "counts a change made in pico.toml before the window opened, also for a plugin the page needs, which is not shown as always on",
    () =>
      Effect.gen(function* () {
        const off = { ...ui, enabled: false };
        const pico = picoDouble(
          [],
          all.map((one) => (one === ui ? off : one)),
        );
        const page = yield* mount(pico);
        expect(page.bar()).toBe("1 change applies after a restart.");
        expect(page.text()).toContain("Off after a restart");
        expect(page.text()).toContain("pico.toml turns it off.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says why a plugin that is chosen on is off, and shows no switches when pico.toml does not parse",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([], all);
        pico.state.statuses.set(notes.package, {
          _tag: "Off",
          reason: "its setup threw: boom",
          problem: true,
        });
        const page = yield* mount(pico);
        expect(page.text()).toContain("Off: its setup threw: boom");
        pico.state.unreadable = "failed to parse pico.toml: line 3";
        yield* wait("2 seconds");
        expect(page.text()).toContain("pico cannot read pico.toml");
        expect(page.text()).toContain("line 3");
        expect(page.all("input[role=switch]")).toHaveLength(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that a plugin is off while one it needs is off before the reason of its start, and stops claiming that reason once the one it needs is chosen on",
    () =>
      Effect.gen(function* () {
        const off = [transcript, models, { ...loop, enabled: false, enabledAtStart: false }, notes];
        const pico = picoDouble([], off);
        pico.state.statuses.set(notes.package, {
          _tag: "Off",
          reason: "needs pico/loop, which is off",
          problem: true,
        });
        const page = yield* mount(pico);
        const whyOf = (name: string) => {
          const ids = (switchOf(page, name)?.getAttribute("aria-describedby") ?? "").split(" ");
          return ids.map((id) => page.element.querySelector(`[id="${id}"]`)?.textContent ?? "");
        };
        const whyBox = (text: string) =>
          page.all('[id$=":why"]').find((each) => each.textContent === text);
        expect(page.text()).toContain("Off while pico/loop is off.");
        expect(page.text()).not.toContain("Off: needs pico/loop");
        expect(whyOf("acme/notes")[0]).toBe("Off while pico/loop is off.");
        expect(whyBox("Off while pico/loop is off.")?.className).not.toContain("_problem_");
        yield* page.toggle(switchOf(page, "pico/loop"));
        expect(page.text()).not.toContain("needs pico/loop, which is off");
        expect(page.text()).toContain("Applies after a restart.");
        pico.state.statuses.set(models.package, {
          _tag: "Off",
          reason: "its setup threw: boom",
          problem: true,
        });
        yield* wait("2 seconds");
        expect(page.text()).toContain("Off: its setup threw: boom");
        expect(whyOf("pico/models")[0]).toBe("Off: its setup threw: boom");
        expect(whyBox("Off: its setup threw: boom")?.className).toContain("_problem_");
        expect(whyBox("Off: its setup threw: boom")?.parentElement?.className).toContain("_long_");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says on the row of a plugin whose UI did not load why, leaves its switch on and its title as it is, and drops the line while the plugin is chosen off, once its UI loads, and for a plugin pico lists as off",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([], all);
        pico.state.statuses.set(fold.package, {
          _tag: "Off",
          reason: "its setup threw: boom",
          problem: true,
        });
        const page = yield* mount(pico);
        const line = "Its UI did not load: Error: no city is set";
        const whyBox = (text: string) =>
          page.all('[id$=":why"]').find((each) => each.textContent === text);
        expect(page.text()).not.toContain("Its UI did not load");

        yield* pico.loadFailed([
          { plugin: "acme/notes", reason: "Error: no city is set" },
          { plugin: "pico/fold", reason: "Error: no city is set" },
        ]);
        yield* wait("1 second");
        const row = switchOf(page, "acme/notes") as HTMLInputElement;
        expect(page.texts('[id$=":why"]')).toContain(line);
        expect(page.text().split("Its UI did not load").length).toBe(2);
        expect(whyBox(line)?.className).toContain("_problem_");
        expect(whyBox(line)?.parentElement?.className).toContain("_long_");
        expect(row.checked).toBe(true);
        expect(row.className).not.toContain("_idle_");
        expect(row.parentElement?.className).not.toContain("_dark_");
        const described = (row.getAttribute("aria-describedby") ?? "").split(" ");
        expect(
          described.map((id) => page.element.querySelector(`[id="${id}"]`)?.textContent),
        ).toContain(line);
        expect(page.text()).toContain("Off: its setup threw: boom");

        yield* page.toggle(row);
        expect(page.text()).not.toContain("Its UI did not load");
        yield* page.toggle(row);
        expect(page.text()).toContain(line);

        yield* pico.loadFailed([]);
        yield* wait("1 second");
        expect(page.text()).not.toContain("Its UI did not load");
      }).pipe(Effect.scoped),
  );

  it.effect("searches by every word of the name, description or package", () =>
    Effect.gen(function* () {
      const page = yield* mount(picoDouble([], all));
      yield* page.type(page.field("find"), "does pico/fold");
      expect(page.all("h3").map((each) => each.textContent)).toStrictEqual(["pico/fold"]);
      yield* page.type(page.field("find"), "nothing here");
      expect(page.text()).toContain("No plugin matches “nothing here”.");
    }).pipe(Effect.scoped),
  );
});
