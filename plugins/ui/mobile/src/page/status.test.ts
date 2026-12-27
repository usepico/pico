import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Component from "effect/ui/Component";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import { AskPairing } from "@usepico/ui-mobile/api";
import { Status } from "@usepico/ui-mobile/view";

const status = HtmlLocator.role("status");

const idle = { progress: { _tag: "Idle" }, refused: null, installed: false } as const;

it.effect(
  "says that the app connects or why it is disconnected, and nothing while it is connected",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(Status, {});
      scene
        .loaded("pico", { _tag: "Paired" })
        .loaded("update", idle)
        .loaded("connection", { _tag: "Connecting" })
        .expect(status)
        .toHaveText("Connecting…")
        .loaded("connection", { _tag: "Disconnected", reason: "pico/server stopped" })
        .expect(status)
        .toHaveText("Disconnected")
        .expect(Locator.text("pico/server stopped"))
        .toExist()
        .loaded("connection", { _tag: "Connected", port: 51234 })
        .expect(status)
        .toBeAbsent()
        .expect(Locator.text("pico/server stopped"))
        .toBeAbsent();
      expect(scene).toBeDefined();
    }),
);

it.effect("says that the phone was unpaired and leads to the pairing page", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(Status, {});
    scene
      .loaded("pico", { _tag: "Unpaired" })
      .loaded("update", idle)
      .loaded("connection", { _tag: "Disconnected", reason: "pico no longer accepts this phone" })
      .expect(status)
      .toHaveText("This phone was unpaired")
      .click(HtmlLocator.role("button", { name: "Pair again" }))
      .resolve(AskPairing, Component.noop);
    expect(scene).toBeDefined();
  }),
);

it.effect("says how far the fetch of pico's page is, and why it failed", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(Status, {});
    scene
      .loaded("pico", { _tag: "Paired" })
      .loaded("connection", { _tag: "Connected", port: 1 })
      .loaded("update", { ...idle, progress: { _tag: "Fetching", done: 1_000, total: 4_000 } })
      .expect(status)
      .toHaveText("Fetching pico's page: 25%")
      .loaded("update", { ...idle, progress: { _tag: "Failed", reason: "pico is out of reach" } })
      .expect(status)
      .toHaveText("pico's page could not be fetched")
      .expect(Locator.text("pico is out of reach"))
      .toExist();
    expect(scene).toBeDefined();
  }),
);

it.effect("says that the newest page did not start, and what the phone shows instead", () =>
  Effect.gen(function* () {
    const scene = yield* HtmlScene.make(Status, {});
    const refused = {
      id: "bbbbbbbbbbbb",
      reason: "it did not say that it started within 10 seconds",
    };
    scene
      .loaded("pico", { _tag: "Paired" })
      .loaded("connection", { _tag: "Connected", port: 1 })
      .loaded("update", { ...idle, refused })
      .expect(status)
      .toHaveText("pico's newest page did not start, so this phone shows the page from before")
      .expect(Locator.text(refused.reason))
      .toExist()
      .loaded("update", { ...idle, refused, installed: true })
      .expect(status)
      .toHaveText("pico's newest page did not start, and this phone has no page from before");
    expect(scene).toBeDefined();
  }),
);
