import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as HtmlLocator from "effect/ui/html/testing/HtmlLocator";
import * as HtmlScene from "effect/ui/html/testing/HtmlScene";
import * as Locator from "effect/ui/testing/Locator";
import { OfferLink } from "@usepico/devices/api";
import { ServerId } from "@usepico/relay-channel";
import { Pair, SavePairing, ScanCode } from "@usepico/ui-mobile/api";
import { PairPage } from "@usepico/ui-mobile/pair-page";

const linkTo = (relay: string) =>
  Schema.encodeSync(OfferLink)({
    hostKey: new Uint8Array(32),
    secret: "s".repeat(43),
    routes: [{ _tag: "Relay", relay, serverId: ServerId.make("i".repeat(43)) }],
  });
const link = linkTo("wss://relay.example");
const other = linkTo("wss://other.example:8443");

const linkField = HtmlLocator.role("textbox", { name: "Pairing link" });
const nameField = HtmlLocator.role("textbox", { name: "This phone's name, as pico will list it" });
const button = (name: string) => HtmlLocator.role("button", { name });
const alert = HtmlLocator.role("alert");

const alone = HtmlScene.make(PairPage, {
  alone: true,
  deviceName: "test phone",
  detour: false,
}).pipe(
  Effect.map((scene) =>
    scene.loaded("pico", { _tag: "None" }).loaded("asked", { nth: 0, link: null }),
  ),
);

const over = (pico: "Paired" | "Unpaired" | "HomeFile") =>
  HtmlScene.make(PairPage, { alone: false, deviceName: "test phone", detour: false }).pipe(
    Effect.map((scene) =>
      scene.loaded("pico", { _tag: pico }).loaded("asked", { nth: 0, link: null }),
    ),
  );

const pairAs = (deviceName: string) =>
  Pair.make({ offer: Schema.decodeSync(OfferLink)(link), deviceName }).pipe(
    Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop }),
  );

describe("the pairing page of a phone with no pico", () => {
  it.effect(
    "pairs with a pasted link under the phone's name after a press on Pair, and shows the relay's host before that",
    () =>
      Effect.gen(function* () {
        const scene = yield* alone;
        scene
          .expect(button("Pair"))
          .toBeDisabled()
          .expect(nameField)
          .toHaveValue("test phone")
          .type(linkField, ` ${link}\n`)
          .expect(Locator.text("Relay: relay.example"))
          .toExist()
          .expectExact()
          .type(nameField, " my phone ")
          .click(button("Pair"))
          .expectExact(pairAs("my phone"))
          .expect(button("Pairing…"))
          .toBeDisabled()
          .resolve(Pair, Component.noop);
        expect(scene).toBeDefined();
      }),
  );

  it.effect("says that a text is no pairing link and cannot pair with it", () =>
    Effect.gen(function* () {
      const scene = yield* alone;
      scene
        .type(linkField, "https://example.com/")
        .expect(alert)
        .toHaveText(/isn't a pico pairing link/u)
        .expect(button("Pair"))
        .toBeDisabled()
        .submit(linkField)
        .expectExact();
      expect(scene).toBeDefined();
    }),
  );

  it.effect.each([
    { failure: "unreachable", says: /Can't reach the relay/u },
    { failure: "noAnswer", says: /pico didn't answer/u },
    { failure: "dropped", says: /connection ended while pairing/u },
    { failure: "expired", says: /has expired/u },
    { failure: "refused", says: /no longer works/u },
  ] as const)("keeps the form and says why it could not pair: $failure", ({ failure, says }) =>
    Effect.gen(function* () {
      const scene = yield* alone;
      scene
        .type(linkField, link)
        .click(button("Pair"))
        .fail(Pair, { _tag: "NotPaired", failure })
        .expect(alert)
        .toHaveText(says)
        .expect(linkField)
        .toHaveValue(link)
        .type(linkField, other)
        .expect(alert)
        .toBeAbsent()
        .click(button("Pair"))
        .resolve(Pair, Component.noop);
      expect(scene).toBeDefined();
    }),
  );

  it.effect(
    "says that pico paired the phone when the pairing could not be saved, and saves it again without another link",
    () =>
      Effect.gen(function* () {
        const scene = yield* alone;
        scene
          .type(linkField, link)
          .click(button("Pair"))
          .fail(Pair, { _tag: "NotSaved", problem: "the keychain is locked" })
          .expect(alert)
          .toHaveText(/pico paired this phone.*the keychain is locked/u)
          .expect(button("Pair"))
          .toBeAbsent()
          .click(button("Save again"))
          .expect(button("Save again"))
          .toBeDisabled()
          .fail(SavePairing, { _tag: "NotSaved", problem: "still locked" })
          .expect(alert)
          .toHaveText(/still locked/u)
          .click(button("Save again"))
          .resolve(SavePairing, Component.noop);
        expect(scene).toBeDefined();
      }),
  );

  it.effect(
    "puts a scanned code in the form like a paste, and keeps the form without a camera",
    () =>
      Effect.gen(function* () {
        const scene = yield* alone;
        scene
          .click(button("Scan the QR code"))
          .resolve(ScanCode, link)
          .expect(linkField)
          .toHaveValue(link)
          .expectExact()
          .click(button("Scan the QR code"))
          .resolve(ScanCode, null)
          .expect(linkField)
          .toHaveValue(link)
          .click(button("Scan the QR code"))
          .fail(ScanCode, "This device has no camera.")
          .expect(alert)
          .toHaveText("This device has no camera.")
          .expect(linkField)
          .toHaveValue(link)
          .click(button("Scan the QR code"))
          .resolve(ScanCode, "a Wi-Fi password")
          .expect(alert)
          .toHaveText(/isn't a pico pairing link/u);
        expect(scene).toBeDefined();
      }),
  );
});

describe("the pairing page of a phone that has a pico", () => {
  it.effect(
    "opens with a link the app was opened with and pairs only after it has asked whether to replace the pairing",
    () =>
      Effect.gen(function* () {
        const scene = yield* over("Paired");
        scene
          .expect(HtmlLocator.role("dialog"))
          .toBeAbsent()
          .loaded("asked", { nth: 1, link })
          .expect(linkField)
          .toHaveValue(link)
          .click(button("Pair"))
          .expectExact()
          .expect(alert)
          .toHaveText(/already paired/u)
          .click(button("Keep it"))
          .expectExact()
          .expect(alert)
          .toBeAbsent()
          .click(button("Pair"))
          .submit(linkField)
          .expectExact()
          .click(button("Pair and replace"))
          .expectExact(pairAs("test phone"))
          .resolve(Pair, Component.noop);
        expect(scene).toBeDefined();
      }),
  );

  it.effect("asks again when another link arrives after the question", () =>
    Effect.gen(function* () {
      const scene = yield* over("Paired");
      scene
        .loaded("asked", { nth: 1, link })
        .click(button("Pair"))
        .loaded("asked", { nth: 2, link: other })
        .expect(button("Pair and replace"))
        .toBeAbsent()
        .expect(Locator.text("Relay: other.example:8443"))
        .toExist();
      expect(scene).toBeDefined();
    }),
  );

  it.effect(
    "goes on naming the pico it pairs with or saves when another link or a scanned code arrives meanwhile",
    () =>
      Effect.gen(function* () {
        const scene = yield* over("Unpaired");
        scene
          .loaded("asked", { nth: 1, link })
          .click(button("Scan the QR code"))
          .keepPending(ScanCode)
          .click(button("Pair"))
          .expect(button("Close"))
          .toBeDisabled()
          .loaded("asked", { nth: 2, link: other })
          .expect(linkField)
          .toHaveValue(link)
          .resolve(ScanCode, other)
          .expect(linkField)
          .toHaveValue(link)
          .expect(button("Pairing…"))
          .toBeDisabled()
          .fail(Pair, { _tag: "NotSaved", problem: "the keychain is locked" })
          .click(button("Close"))
          .loaded("asked", { nth: 3, link: other })
          .expect(button("Save again"))
          .toExist()
          .expect(linkField)
          .toHaveValue(link)
          .expect(Locator.text("Relay: relay.example"))
          .toExist();
        expect(scene).toBeDefined();
      }),
  );

  it.effect(
    "pairs an unpaired phone without that question, and closes until it is asked for again",
    () =>
      Effect.gen(function* () {
        const scene = yield* over("Unpaired");
        scene
          .loaded("asked", { nth: 1, link: null })
          .expect(alert)
          .toHaveText(/This phone was unpaired/u)
          .click(button("Close"))
          .expect(HtmlLocator.role("dialog"))
          .toBeAbsent()
          .loaded("asked", { nth: 2, link })
          .click(button("Pair"))
          .expectExact(Pair)
          .resolve(Pair, Component.noop);
        expect(scene).toBeDefined();
      }),
  );

  it.effect("has no form while bun run mobile says which pico the app runs on", () =>
    Effect.gen(function* () {
      const scene = yield* over("HomeFile");
      scene
        .loaded("asked", { nth: 1, link })
        .expect(Locator.text("bun run mobile started this app", { exact: false }))
        .toExist()
        .expect(linkField)
        .toBeAbsent()
        .expect(button("Close"))
        .toBeDisabled(false);
      expect(scene).toBeDefined();
    }),
  );
});
