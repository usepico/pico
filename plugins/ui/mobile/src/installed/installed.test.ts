// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { launchGetting } from "@usepico/ui-mobile/installed";
import { phoneDocument, settled, textOf } from "../../test/document.ts";
import { phoneShell } from "../../test/shell.ts";

let registered: Array<string> = [];
beforeEach(() => {
  registered = phoneDocument();
});

it.effect("asks the app for its own page when the host has no pairing to fetch with", () =>
  Effect.gen(function* () {
    const phone = yield* phoneShell();
    launchGetting(phone.shell);
    yield* phone.askedInstalled;
    expect(textOf("getting")).toBe("");
  }),
);

it.effect("asks the app for its own page when the pairing cannot be read", () =>
  Effect.gen(function* () {
    const phone = yield* phoneShell();
    phone.keychain.broken = "the keychain is locked";
    launchGetting(phone.shell);
    yield* phone.askedInstalled;
  }),
);

it.effect(
  "says that the host was unpaired, and offers to pair again, which asks the app for its own page",
  () =>
    Effect.gen(function* () {
      const phone = yield* phoneShell();
      phone.keychain.saved =
        '{"_tag":"Unpaired","hostId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}';
      launchGetting(phone.shell);
      yield* settled(() => textOf("getting").includes("This phone was unpaired"));
      [...document.querySelectorAll("button")]
        .find(({ textContent }) => textContent === "Pair again")
        ?.click();
      yield* phone.askedInstalled;
    }),
);

it.effect("registers pico's colors as colors, as the page pico built does", () =>
  Effect.gen(function* () {
    const phone = yield* phoneShell();
    launchGetting(phone.shell);
    yield* phone.askedInstalled;
    expect(document.documentElement.style.getPropertyValue("--background")).toBe(
      "light-dark(#ffffff, #131316)",
    );
    expect(registered).toContain("--background");
  }),
);

it.effect(
  "tells the app that it is at the bottom of its stack, so that the app's bar stays under it",
  () =>
    Effect.gen(function* () {
      const phone = yield* phoneShell();
      phone.keychain.saved =
        '{"_tag":"Unpaired","hostId":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"}';
      launchGetting(phone.shell);
      yield* settled(() => textOf("getting").includes("This phone was unpaired"));
      expect(phone.bar.root).toStrictEqual([true]);
    }),
);
