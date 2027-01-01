import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import * as Component from "effect/ui/Component";
import { OpenHosts } from "@usepico/ui-mobile/api";
import { Getting } from "@usepico/ui-mobile/getting";

const bar = HtmlLocator.role("progressbar");

const first = { progress: { _tag: "Idle" }, bar: null, refused: null, installed: true } as const;

it.effect(
  "tells in plain words that it gets pico ready, with a bar that fills and the megabytes, and keeps the bar where it was when the connection ends",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(Getting, { hasBar: false });
      scene
        .loaded("pico", { _tag: "Paired" })
        .loaded("connection", { _tag: "Connecting" })
        .loaded("update", first)
        .expect(HtmlLocator.role("heading"))
        .toHaveText("Getting pico ready on this phone")
        .expect(Locator.text("Connecting to pico…"))
        .toExist()
        .expect(bar)
        .toExist()
        .loaded("connection", { _tag: "Connected", port: 1 })
        .loaded("update", {
          ...first,
          progress: { _tag: "Fetching", done: 400_000, total: 1_600_000 },
          bar: { done: 400_000, total: 1_600_000 },
        })
        .expect(Locator.text("25% · 0.4 of 1.6 MB"))
        .toExist()
        .expect(bar)
        .toHaveAttribute("value", "25")
        .loaded("connection", { _tag: "Disconnected", reason: "pico/server stopped" })
        .expect(Locator.text("Disconnected"))
        .toExist()
        .expect(Locator.text("pico/server stopped"))
        .toExist()
        .expect(Locator.text("25% · 0.4 of 1.6 MB"))
        .toExist()
        .expect(bar)
        .toHaveAttribute("value", "25");
      expect(scene).toBeDefined();
    }),
);

it.effect("says which file failed, that it tries again, and that a newest page did not start", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(Getting, { hasBar: false });
    scene
      .loaded("pico", { _tag: "Paired" })
      .loaded("connection", { _tag: "Connected", port: 1 })
      .loaded("update", {
        ...first,
        progress: { _tag: "Failed", reason: "plugin.@me+clock.js did not arrive whole" },
        bar: { done: 1, total: 4 },
      })
      .expect(Locator.text("plugin.@me+clock.js did not arrive whole. Trying again."))
      .toExist()
      .loaded("connection", { _tag: "Disconnected", reason: "lost the connection to pico/server" })
      .expect(Locator.text("plugin.@me+clock.js did not arrive whole. Trying again."))
      .toBeAbsent()
      .loaded("connection", { _tag: "Connected", port: 1 })
      .loaded("update", {
        ...first,
        refused: { id: "bbbbbbbbbbbb", reason: "it did not say that it started within 10 seconds" },
      })
      .expect(
        Locator.text("pico's newest page did not start, and this phone has no page from before"),
      )
      .toExist();
    expect(scene).toBeDefined();
  }),
);

it.effect("shows nothing when the app already has a page of pico's to show", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(Getting, { hasBar: false });
    scene
      .loaded("pico", { _tag: "Paired" })
      .loaded("connection", { _tag: "Connecting" })
      .loaded("update", { ...first, installed: false })
      .expect(HtmlLocator.role("heading"))
      .toBeAbsent();
    expect(scene).toBeDefined();
  }),
);

it.effect(
  "says that the host was unpaired instead of fetching, and leads to the app's own page",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(Getting, { hasBar: false });
      scene
        .loaded("pico", { _tag: "Unpaired" })
        .loaded("connection", { _tag: "Disconnected", reason: "pico no longer accepts this phone" })
        .loaded("update", first)
        .expect(HtmlLocator.role("heading"))
        .toHaveText("This phone was unpaired")
        .expect(bar)
        .toBeAbsent()
        .click(HtmlLocator.role("button", { name: "Pair again" }))
        .resolve(OpenHosts, Component.noop);
      expect(scene).toBeDefined();
    }),
);

it.effect(
  "leads to the Hosts screen from every state of the first fetch, so that a pico that never delivers its page does not hold the phone",
  () =>
    Effect.gen(function* () {
      const hosts = HtmlLocator.role("button", { name: "Hosts" });
      const scene = yield* HtmlScene.make(Getting, { hasBar: false });
      scene
        .loaded("pico", { _tag: "Paired" })
        .loaded("connection", { _tag: "Connecting" })
        .loaded("update", first)
        .expect(hosts)
        .toExist()
        .loaded("connection", { _tag: "Disconnected", reason: "pico/server stopped" })
        .expect(hosts)
        .toExist()
        .loaded("connection", { _tag: "Connected", port: 1 })
        .loaded("update", {
          ...first,
          progress: { _tag: "Fetching", done: 1, total: 4 },
          bar: { done: 1, total: 4 },
        })
        .expect(hosts)
        .toExist()
        .loaded("update", { ...first, refused: { id: "bbbbbbbbbbbb", reason: "it did not start" } })
        .expect(hosts)
        .toExist()
        .click(hosts)
        .resolve(OpenHosts, Component.noop);
      expect(scene).toBeDefined();
    }),
);

it.effect(
  "has no Hosts button while the app shows its bar, and keeps Pair again after an unpairing",
  () =>
    Effect.gen(function* () {
      const withBar = yield* HtmlScene.make(Getting, { hasBar: true });
      withBar
        .loaded("pico", { _tag: "Paired" })
        .loaded("connection", { _tag: "Connected", port: 1 })
        .loaded("update", first)
        .expect(HtmlLocator.role("button", { name: "Hosts" }))
        .toBeAbsent();
      const without = yield* HtmlScene.make(Getting, { hasBar: false });
      without
        .loaded("pico", { _tag: "Paired" })
        .loaded("connection", { _tag: "Connected", port: 1 })
        .loaded("update", first)
        .expect(HtmlLocator.role("button", { name: "Hosts" }))
        .toExist();
      const unpaired = yield* HtmlScene.make(Getting, { hasBar: true });
      unpaired
        .loaded("pico", { _tag: "Unpaired" })
        .loaded("connection", { _tag: "Disconnected", reason: "pico no longer accepts this phone" })
        .loaded("update", first)
        .expect(HtmlLocator.role("button", { name: "Pair again" }))
        .toExist();
      expect(unpaired).toBeDefined();
    }),
);
