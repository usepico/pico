// @vitest-environment happy-dom
import { beforeEach, describe, expect, it, vi } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { DaemonFailed } from "@usepico/ui/client";
import { open, picoDouble, wait } from "../test/settings-ui.ts";
import { fold, models, retention, switchOf, waitingFold, window } from "../test/tabs.ts";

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

  it.effect(
    "shows the tab that pressed Restart pico why pico refused to restart, and lets the user press it again",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [waitingFold, models]);
        pico.state.restartAnswer = () =>
          Effect.succeed({
            _tag: "Refused",
            message: "pico.toml: bad enabled. pico keeps running.",
          });
        const { plugins } = yield* window(pico);
        yield* plugins.click(plugins.field("bar:main"));
        yield* wait("1 second");
        expect(plugins.bar()).toBe(
          "pico did not restart. pico.toml: bad enabled. pico keeps running.",
        );
        expect(plugins.field("bar:main")?.textContent).toBe("Restart pico");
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
  it.effect(
    "keeps saying that it restarts in a tab whose plugins were listed before the save, when its poll fails as pico shuts down, and says that pico is back once it is",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [models, fold]);
        const { settings, plugins } = yield* window(pico);
        yield* settings.type(settings.field(retention.key), "30");
        yield* plugins.toggle(switchOf(plugins, "pico/fold"));
        yield* plugins.click(plugins.field("bar:main"));
        pico.state.failing = { _tag: "Failed", message: "pico is shutting down" };
        yield* plugins.click(plugins.field("bar:main"));
        expect(pico.state.restarts).toBe(1);
        yield* wait("3 seconds");
        expect(settings.bar()).toBe("Restarting. 1 unsaved change stays here.");

        pico.state.failing = null;
        pico.state.connected = false;
        yield* wait("2 seconds");
        pico.state.plugins = pico.state.plugins.map((one) => ({
          ...one,
          enabledAtStart: one.enabled,
        }));
        pico.state.connected = true;
        yield* wait("1 second");
        expect(settings.bar()).toBe("pico is back. 1 unsaved change.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is said by the page that loads right after pico is back, with the change still unsaved, and the notice ends by itself",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [models, fold]);
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { settings, plugins } = yield* window(pico);
            yield* settings.type(settings.field(retention.key), "30");
            yield* plugins.toggle(switchOf(plugins, "pico/fold"));
            yield* plugins.click(plugins.field("bar:main"));
            yield* plugins.click(plugins.field("bar:main"));
            pico.state.connected = false;
            yield* wait("2 seconds");
            pico.state.plugins = pico.state.plugins.map((one) => ({
              ...one,
              enabledAtStart: one.enabled,
            }));
            pico.state.connected = true;
            yield* wait("1 second");
            expect(settings.bar()).toBe("pico is back. 1 unsaved change.");
          }),
        );

        const settings = yield* open(pico.layer, "settings");
        const plugins = yield* open(pico.layer, "plugins");
        expect(settings.bar()).toBe("pico is back. 1 unsaved change.");
        expect(plugins.bar()).toBe("pico is back.");
        yield* wait("2 seconds");
        expect([settings.barState(), plugins.barState()]).toStrictEqual(["Unsaved", "Clean"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not say that pico is back on the list of a poll that was asked before the change was saved in the other tab, and says it once pico is",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [models, fold]);
        const { settings, plugins } = yield* window(pico);
        yield* settings.type(settings.field(retention.key), "30");
        pico.state.slowSwitches = "5 seconds";
        yield* wait("1 second");
        yield* plugins.toggle(switchOf(plugins, "pico/fold"));
        yield* plugins.click(plugins.field("bar:main"));
        yield* plugins.click(plugins.field("bar:main"));
        expect(pico.state.restarts).toBe(1);
        yield* wait("5 seconds");
        expect(settings.bar()).toBe("Restarting. 1 unsaved change stays here.");

        pico.state.connected = false;
        yield* wait("2 seconds");
        pico.state.plugins = pico.state.plugins.map((one) => ({
          ...one,
          enabledAtStart: one.enabled,
        }));
        pico.state.connected = true;
        yield* wait("1 second");
        expect(settings.bar()).toBe("pico is back. 1 unsaved change.");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is not said again by a tab opened two minutes after the notice, which a tab closed while it was shown leaves behind",
    () =>
      Effect.gen(function* () {
        vi.useFakeTimers({ toFake: ["Date"] });
        try {
          const pico = picoDouble([retention], [models, fold]);
          yield* Effect.scoped(
            Effect.gen(function* () {
              const { settings, plugins } = yield* window(pico);
              yield* settings.type(settings.field(retention.key), "30");
              yield* plugins.toggle(switchOf(plugins, "pico/fold"));
              yield* plugins.click(plugins.field("bar:main"));
              yield* plugins.click(plugins.field("bar:main"));
              pico.state.connected = false;
              yield* wait("2 seconds");
              pico.state.plugins = pico.state.plugins.map((one) => ({
                ...one,
                enabledAtStart: one.enabled,
              }));
              pico.state.connected = true;
              yield* wait("1 second");
              expect(settings.bar()).toBe("pico is back. 1 unsaved change.");
            }),
          );

          vi.setSystemTime(Date.now() + 120_000);
          const settings = yield* open(pico.layer, "settings");
          expect(settings.bar()).toBe("1 unsaved change");
        } finally {
          vi.useRealTimers();
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is said by both tabs as soon as one hears that pico is back, and ends in both together",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [models, fold]);
        const { settings, plugins } = yield* window(pico);
        yield* settings.type(settings.field(retention.key), "30");
        yield* plugins.toggle(switchOf(plugins, "pico/fold"));
        yield* plugins.click(plugins.field("bar:main"));
        yield* plugins.click(plugins.field("bar:main"));
        pico.state.connected = false;
        yield* wait("2 seconds");
        pico.state.plugins = pico.state.plugins.map((one) => ({
          ...one,
          enabledAtStart: one.enabled,
        }));
        pico.state.slowSwitches = "5 seconds";
        pico.state.connected = true;
        yield* wait("1 second");
        expect([settings.bar(), plugins.bar()]).toStrictEqual([
          "pico is back. 1 unsaved change.",
          "pico is back.",
        ]);
        yield* wait("6 seconds");
        expect([settings.barState(), plugins.barState()]).toStrictEqual(["Unsaved", "Clean"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is taken up by a tab that still says that pico is back when another tab begins a restart, and its notice does not end that restart for the others",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([retention], [models, fold]);
        const { settings, plugins } = yield* window(pico);
        yield* plugins.toggle(switchOf(plugins, "pico/fold"));
        yield* plugins.click(plugins.field("bar:main"));
        yield* plugins.click(plugins.field("bar:main"));
        pico.state.connected = false;
        yield* wait("2 seconds");
        pico.state.plugins = pico.state.plugins.map((one) => ({
          ...one,
          enabledAtStart: one.enabled,
        }));
        pico.state.connected = true;
        yield* wait("1 second");
        const late = yield* open(pico.layer, "settings");
        expect(late.bar()).toBe("pico is back.");
        yield* plugins.toggle(switchOf(plugins, "pico/models"));
        yield* plugins.click(plugins.field("bar:main"));
        while (plugins.barState() === "Back") yield* wait("100 millis");
        expect([settings.barState(), plugins.barState()]).toStrictEqual(["Waiting", "Waiting"]);
        expect(late.bar()).toBe("pico is back.");
        yield* plugins.click(plugins.field("bar:main"));
        expect(late.bar()).toBe("Restarting. Running sessions pick up where they were.");
        yield* wait("2 seconds");
        const fresh = yield* open(pico.layer, "settings");
        expect(fresh.bar()).toBe("Restarting. Running sessions pick up where they were.");
      }).pipe(Effect.scoped),
  );
});
