// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { open, type Page, picoDouble, plugin, wait } from "../test/settings-ui.ts";

const ui = { ...plugin("pico/ui"), enabled: false };
const compaction = plugin("pico/compaction", ["pico/ui"]);
const automation = plugin("pico/automation");
const ask = { ...plugin("pico/ask"), enabled: false };
const custom = plugin("acme/custom-user", [], {
  package: "@usepico/custom-user",
  name: null,
  own: false,
});
const fold = { ...plugin("pico/fold"), enabled: false };
const all = [ui, compaction, automation, ask, custom, fold];

const restricted = {
  id: "start-1",
  failures: [
    {
      restricted: false,
      at: "2027-01-01T00:00:00.000Z",
      ended: "exited with code 79 before it was ready",
      code: 79,
      problems: ['tool "count_things" is in both pico/automation-tools and me/clash'],
    },
  ],
  home: "/home/pico",
  log: "/home/pico/logs/launcher.log",
};

const forRestricted = {
  _tag: "Off",
  reason: "pico runs restricted",
  problem: true,
  restricted: true,
} as const;

const mount = (pico: ReturnType<typeof picoDouble>) =>
  Effect.gen(function* () {
    const page = yield* open(pico.layer, "plugins");
    yield* wait("1 second");
    return page;
  });

const rowOf = (page: Page, title: string) =>
  page
    .all('[data-testid="settings-ui/plugin"]')
    .find((row) => row.querySelector("h3")?.textContent === title);

describe("the Plugins page of a restricted start", () => {
  beforeEach(() => globalThis.sessionStorage.clear());

  it.effect(
    "says why pico runs restricted once at the top, and gives a plugin that the start turned off one short line, also when pico.toml turns it off",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([], all);
        pico.state.restricted = restricted;
        pico.state.statuses.set(automation.package, forRestricted);
        pico.state.statuses.set(ask.package, forRestricted);
        pico.state.statuses.set(custom.package, forRestricted);
        const page = yield* mount(pico);
        expect(page.texts('[data-testid="settings-ui/restricted"]')).toHaveLength(1);
        expect(page.text()).toContain(
          'tool "count_things" is in both pico/automation-tools and me/clash',
        );
        expect(page.text().split("pico runs restricted").length).toBe(2 + 3);
        for (const title of ["pico/automation", "pico/ask", "@usepico/custom-user"]) {
          const text = rowOf(page, title)?.textContent ?? "";
          expect(text, title).toContain("Off while pico runs restricted.");
          expect(text, title).not.toContain("Applies after a restart");
          expect(text, title).not.toContain("Off:");
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "never says that a plugin that runs is off while what it needs is off in pico.toml, though the start runs it",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([], all);
        pico.state.restricted = restricted;
        const page = yield* mount(pico);
        expect(rowOf(page, "pico/compaction")?.textContent).not.toContain("Off while");
        expect(rowOf(page, "pico/fold")?.textContent).toContain("Applies after a restart.");
      }).pipe(Effect.scoped),
  );

  it.effect("lists a user plugin under a pico scope under Yours", () =>
    Effect.gen(function* () {
      const pico = picoDouble([], all);
      pico.state.restricted = restricted;
      const page = yield* mount(pico);
      const sections = page.all("section");
      const yours = sections.find(
        (section) => section.querySelector("h2")?.textContent === "Yours",
      );
      expect(yours?.textContent).toContain("@usepico/custom-user");
      expect(yours?.textContent).not.toContain("pico/automation");
    }).pipe(Effect.scoped),
  );

  it.effect("draws no note and keeps the page as it was in a normal start", () =>
    Effect.gen(function* () {
      const page = yield* mount(picoDouble([], all));
      expect(page.texts('[data-testid="settings-ui/restricted"]')).toHaveLength(0);
      expect(page.text()).toContain("Off while pico/ui is off.");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps saying why pico runs restricted after a save", () =>
    Effect.gen(function* () {
      const pico = picoDouble([], all);
      pico.state.restricted = restricted;
      const page = yield* mount(pico);
      const switchOfFold = page
        .all("input[role=switch]")
        .find((each) => each.getAttribute("aria-label") === "pico/fold");
      yield* page.toggle(switchOfFold);
      yield* page.click(page.field("bar:main"));
      yield* wait("2 seconds");
      expect(pico.state.switchCalls).toStrictEqual([{ [fold.package]: true }]);
      expect(page.texts('[data-testid="settings-ui/restricted"]')).toHaveLength(1);
    }).pipe(Effect.scoped),
  );
});
