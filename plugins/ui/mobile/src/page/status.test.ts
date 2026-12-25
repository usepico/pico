import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Component from "effect/ui/Component";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import { AskPairing } from "@usepico/ui-mobile/api";
import { Status } from "@usepico/ui-mobile/view";

const status = HtmlLocator.role("status");

it.effect(
  "says that the app connects or why it is disconnected, and nothing while it is connected",
  () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(Status, {});
      scene
        .loaded("pico", { _tag: "Paired" })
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
      .loaded("connection", { _tag: "Disconnected", reason: "pico no longer accepts this phone" })
      .expect(status)
      .toHaveText("This phone was unpaired")
      .click(HtmlLocator.role("button", { name: "Pair again" }))
      .resolve(AskPairing, Component.noop);
    expect(scene).toBeDefined();
  }),
);
