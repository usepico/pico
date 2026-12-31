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
import { CloseForm, Pair, SavePairing, ScanCode } from "@usepico/ui-mobile/api";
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

const opened = (asked: { link?: string | null; scan?: boolean } = {}) =>
  HtmlScene.make(PairPage, { deviceName: "test phone" }).pipe(
    Effect.map((scene) =>
      scene.loaded("asked", { nth: 1, link: asked.link ?? null, scan: asked.scan ?? false }),
    ),
  );

const pairAs = (deviceName: string) =>
  Pair.make({ offer: Schema.decodeSync(OfferLink)(link), deviceName }).pipe(
    Command.match({ onSuccess: () => Component.noop, onFailure: () => Component.noop }),
  );

describe("the form that adds a host", () => {
  it.effect("is closed until the app asks for it", () =>
    Effect.gen(function* () {
      const scene = yield* HtmlScene.make(PairPage, { deviceName: "test phone" });
      scene
        .loaded("asked", { nth: 0, link: null, scan: false })
        .expect(HtmlLocator.role("dialog"))
        .toBeAbsent()
        .loaded("asked", { nth: 1, link: null, scan: false })
        .expect(HtmlLocator.role("dialog"))
        .toExist();
      expect(scene).toBeDefined();
    }),
  );

  it.effect(
    "pairs with a pasted link under the phone's name after a press on Pair, shows the relay's host before that, and closes once pico has paired",
    () =>
      Effect.gen(function* () {
        const scene = yield* opened();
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
          .resolve(Pair, Component.noop)
          .expect(HtmlLocator.role("dialog"))
          .toBeAbsent();
        expect(scene).toBeDefined();
      }),
  );

  it.effect("opens with the link the app was opened with, and pairs only after a press", () =>
    Effect.gen(function* () {
      const scene = yield* opened({ link });
      scene
        .expect(linkField)
        .toHaveValue(link)
        .expectExact()
        .loaded("asked", { nth: 2, link: other, scan: false })
        .expect(linkField)
        .toHaveValue(other)
        .expect(Locator.text("Relay: other.example:8443"))
        .toExist()
        .expectExact();
      expect(scene).toBeDefined();
    }),
  );

  it.effect("says that a text is no pairing link and cannot pair with it", () =>
    Effect.gen(function* () {
      const scene = yield* opened();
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
      const scene = yield* opened();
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
    "says that pico paired the phone when the app did not keep the host, and keeps it again without another link",
    () =>
      Effect.gen(function* () {
        const scene = yield* opened();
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
          .resolve(SavePairing, Component.noop)
          .expect(HtmlLocator.role("dialog"))
          .toBeAbsent();
        expect(scene).toBeDefined();
      }),
  );

  it.effect(
    "puts a scanned code in the form like a paste, and keeps the form without a camera",
    () =>
      Effect.gen(function* () {
        const scene = yield* opened();
        scene
          .click(button("Scan the QR code instead"))
          .resolve(ScanCode, link)
          .expect(linkField)
          .toHaveValue(link)
          .expectExact()
          .click(button("Scan the QR code instead"))
          .resolve(ScanCode, null)
          .expect(linkField)
          .toHaveValue(link)
          .click(button("Scan the QR code instead"))
          .fail(ScanCode, "This device has no camera.")
          .expect(alert)
          .toHaveText("This device has no camera.")
          .expect(linkField)
          .toHaveValue(link)
          .click(button("Scan the QR code instead"))
          .resolve(ScanCode, "a Wi-Fi password")
          .expect(alert)
          .toHaveText(/isn't a pico pairing link/u);
        expect(scene).toBeDefined();
      }),
  );

  it.effect("starts the camera at once when the app asks for the scan, and not before", () =>
    Effect.gen(function* () {
      const scene = yield* opened({ scan: true });
      scene.expectExact(ScanCode).resolve(ScanCode, link).expect(linkField).toHaveValue(link);
      expect(scene).toBeDefined();
      const plain = yield* opened();
      plain.expectExact();
      expect(plain).toBeDefined();
    }),
  );

  it.effect(
    "goes on naming the link it pairs with when another link or a scanned code arrives meanwhile",
    () =>
      Effect.gen(function* () {
        const scene = yield* opened({ link });
        scene
          .click(button("Scan the QR code instead"))
          .keepPending(ScanCode)
          .click(button("Pair"))
          .expect(button("Close"))
          .toBeDisabled()
          .loaded("asked", { nth: 2, link: other, scan: false })
          .expect(linkField)
          .toHaveValue(link)
          .resolve(ScanCode, other)
          .expect(linkField)
          .toHaveValue(link)
          .expect(button("Pairing…"))
          .toBeDisabled()
          .fail(Pair, { _tag: "NotSaved", problem: "the keychain is locked" })
          .click(button("Close"))
          .resolve(CloseForm, Component.noop)
          .loaded("asked", { nth: 3, link: other, scan: false })
          .expect(button("Save again"))
          .toExist()
          .expect(linkField)
          .toHaveValue(link);
        expect(scene).toBeDefined();
      }),
  );

  it.effect("closes on Close and opens again, empty of problems, when the app asks again", () =>
    Effect.gen(function* () {
      const scene = yield* opened();
      scene
        .type(linkField, "nonsense")
        .click(button("Close"))
        .resolve(CloseForm, Component.noop)
        .expect(HtmlLocator.role("dialog"))
        .toBeAbsent()
        .loaded("asked", { nth: 2, link: null, scan: false })
        .expect(HtmlLocator.role("dialog"))
        .toExist();
      expect(scene).toBeDefined();
    }),
  );
});
