// @vitest-environment happy-dom
import { beforeEach, describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Settings } from "@usepico/settings-ui/api";
import {
  countKept,
  followTitle,
  leaveUnsaved,
  open,
  picoDouble,
  wait,
} from "../test/settings-ui.ts";
import { address, models, retention, waitingFold, window } from "../test/tabs.ts";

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
