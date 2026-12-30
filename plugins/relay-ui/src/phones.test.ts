// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import { correction, generate } from "lean-qr";
import { toSvgPath } from "lean-qr/extras/svg";
import { clipboard, failed, offline, phone, picoDouble, settled, show } from "../test/phones.ts";

const link = "usepico://pair?offer=first";
const drawn = (text: string) => toSvgPath(generate(text, { minCorrectionLevel: correction.M }));

const block = `[plugins."@usepico/relay"]
enabled = true`;

const one = phone(1, "Test iPhone");
const two = phone(2, "Test iPhone", 61_000);

describe("the pairing code", () => {
  it.effect(
    "is made only when New code is pressed, shows until when it lasts, and leaves the link out of the page's markup",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        const page = yield* show(pico.layer);
        expect(page.code()).toBeNull();
        expect(page.buttons()).toStrictEqual(["New code"]);
        expect(pico.calls).toStrictEqual([]);

        yield* page.press("New code");
        expect(pico.calls).toStrictEqual(["pico/devices/offer"]);
        expect(page.code()).toBe(drawn(link));
        const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" }).format(600_000);
        expect(page.statuses()).toStrictEqual([`Expires at ${time}`]);
        expect(page.html()).not.toContain("offer=");
      }).pipe(Effect.scoped),
  );

  it.effect("is replaced by a new one, whose link Copy link puts on the clipboard", () =>
    Effect.gen(function* () {
      const written = yield* clipboard();
      const pico = picoDouble();
      const page = yield* show(pico.layer);
      yield* page.press("New code");
      pico.answers.offer = Effect.succeed({
        link: "usepico://pair?offer=second",
        expiresAt: 700_000,
      });
      yield* page.press("New code");
      expect(page.code()).toBe(drawn("usepico://pair?offer=second"));
      yield* page.press("Copy link");
      expect(written).toStrictEqual(["usepico://pair?offer=second"]);
      expect(page.statuses()).toContain("Copied");
    }).pipe(Effect.scoped),
  );

  it.effect("says Copied in a status that was there before, which a screen reader reads out", () =>
    Effect.gen(function* () {
      yield* clipboard();
      const page = yield* show(picoDouble().layer);
      yield* page.press("New code");
      const before = page.statusElements();
      yield* page.press("Copy link");
      const copied = page.statusElements().find(({ textContent }) => textContent === "Copied");
      expect(before.some((element) => element === copied)).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("stays and says why when the link could not be copied", () =>
    Effect.gen(function* () {
      yield* clipboard(() => Promise.reject(new Error("Document is not focused.")));
      const page = yield* show(picoDouble().layer);
      yield* page.press("New code");
      yield* page.press("Copy link");
      expect(page.alerts()).toStrictEqual(["The link was not copied: Document is not focused."]);
      expect(page.statuses()).not.toContain("Copied");
      expect(page.code()).toBe(drawn(link));
    }).pipe(Effect.scoped),
  );

  it.effect("goes with its Copy link once it expires, and the page says so and makes another", () =>
    Effect.gen(function* () {
      const pico = picoDouble();
      const page = yield* show(pico.layer);
      yield* page.press("New code");
      yield* TestClock.setTime(599_990);
      expect(page.code()).not.toBeNull();
      yield* TestClock.setTime(600_000);
      yield* settled();
      expect(page.code()).toBeNull();
      expect(page.buttons()).toStrictEqual(["New code"]);
      expect(page.statuses()).toStrictEqual(["The code expired."]);
      pico.answers.offer = Effect.succeed({ link, expiresAt: 1_200_000 });
      yield* page.press("New code");
      expect(page.code()).toBe(drawn(link));
    }).pipe(Effect.scoped),
  );

  it.effect("goes when a phone pairs, which the page then lists and names", () =>
    Effect.gen(function* () {
      const pico = picoDouble([one]);
      const page = yield* show(pico.layer);
      yield* page.press("New code");
      yield* pico.lists([one, phone(2, "Other phone")]);
      yield* settled();
      expect(page.code()).toBeNull();
      expect(page.buttons()).not.toContain("Copy link");
      expect(page.statuses()).toStrictEqual(["Other phone was paired. Each code pairs one phone."]);
      expect(page.phones()).toStrictEqual(["Test iPhone", "Other phone"]);
    }).pipe(Effect.scoped),
  );

  it.effect("goes when a phone is revoked elsewhere, which voids it", () =>
    Effect.gen(function* () {
      const pico = picoDouble([one]);
      const page = yield* show(pico.layer);
      yield* page.press("New code");
      yield* pico.lists([]);
      yield* settled();
      expect(page.code()).toBeNull();
      expect(page.statuses()).toStrictEqual([
        "The code was removed: revoking a phone voids it too.",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("goes when the same list comes again, as from a pico that restarted", () =>
    Effect.gen(function* () {
      const pico = picoDouble([one]);
      const page = yield* show(pico.layer);
      yield* page.press("New code");
      yield* pico.lists([one]);
      yield* settled();
      expect(page.code()).toBeNull();
      expect(page.statuses()).toStrictEqual([
        "The code was removed: pico may have restarted, which voids it.",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is not shown when the list changed while it was made, and is asked for once however often New code is pressed meanwhile",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([one]);
        const page = yield* show(pico.layer);
        const made = yield* Deferred.make<void>();
        pico.answers.offer = Effect.as(Deferred.await(made), { link, expiresAt: 600_000 });
        yield* page.press("New code");
        yield* page.press("New code");
        expect(pico.calls).toStrictEqual(["pico/devices/offer"]);
        yield* pico.lists([]);
        yield* settled();
        yield* Deferred.succeed(made, undefined);
        yield* settled();
        expect(page.code()).toBeNull();
        expect(page.statuses()).toStrictEqual([
          "The code was removed: revoking a phone voids it too.",
        ]);
      }).pipe(Effect.scoped),
  );
});

describe("the paired phones", () => {
  it.effect("show each phone's name and when it was paired, or that there is none", () =>
    Effect.gen(function* () {
      const pico = picoDouble([one, two]);
      const page = yield* show(pico.layer);
      const time = new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "medium" });
      expect(page.phones()).toStrictEqual(["Test iPhone", "Test iPhone"]);
      expect(page.text()).toContain(`Paired ${time.format(0)}`);
      expect(page.text()).toContain(`Paired ${time.format(61_000)}`);
      yield* pico.lists([]);
      yield* settled();
      expect(page.text()).toContain("No phones paired");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "are revoked only once the question that names the phone is answered with Revoke, and the focus stays in the page",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([one, phone(2, "Other phone")]);
        const page = yield* show(pico.layer);
        yield* page.press("Revoke Other phone");
        expect(page.question()).toBe(
          "Revoke Other phone? It is cut off at once and needs a new code to pair again.",
        );
        expect(page.focused()).toBe("Cancel");
        yield* page.press("Cancel");
        expect(page.question()).toBeNull();
        expect(page.focused()).toBe("Revoke Other phone");
        expect(pico.calls).toStrictEqual([]);

        yield* page.press("Revoke Other phone");
        yield* page.press("Revoke");
        expect(pico.calls).toStrictEqual([`pico/devices/revoke ${phone(2, "").id}`]);
        expect(page.question()).toBeNull();
        expect(page.focused()).toBe("Paired phones");
        yield* pico.lists([one]);
        yield* settled();
        expect(page.phones()).toStrictEqual(["Test iPhone"]);
        expect(page.focused()).toBe("Paired phones");
      }).pipe(Effect.scoped),
  );

  it.effect("keep a phone whose revoke failed, say why, and ask again", () =>
    Effect.gen(function* () {
      const pico = picoDouble([one]);
      const page = yield* show(pico.layer);
      pico.answers.revoke = Effect.fail(failed("the disk is full"));
      yield* page.press("Revoke Test iPhone");
      yield* page.press("Revoke");
      expect(page.alerts()).toStrictEqual(["Test iPhone was not revoked: the disk is full"]);
      expect(page.phones()).toStrictEqual(["Test iPhone"]);
      yield* page.press("Revoke Test iPhone");
      expect(page.alerts()).toStrictEqual([]);
      expect(page.question()).not.toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect("keep the reason a revoke failed until that phone leaves the list", () =>
    Effect.gen(function* () {
      const other = phone(2, "Other phone");
      const pico = picoDouble([one]);
      const page = yield* show(pico.layer);
      const reason = ["Test iPhone was not revoked: the disk is full"];
      pico.answers.revoke = Effect.fail(failed("the disk is full"));
      yield* page.press("Revoke Test iPhone");
      yield* page.press("Revoke");
      yield* pico.lists([one, other]);
      yield* settled();
      expect(page.phones()).toStrictEqual(["Test iPhone", "Other phone"]);
      expect(page.alerts()).toStrictEqual(reason);
      yield* pico.failWatch("the disk is full");
      yield* settled();
      expect(page.phones()).toStrictEqual([]);
      yield* pico.lists([one, other]);
      yield* TestClock.adjust("2 seconds");
      yield* settled();
      expect(page.alerts()).toStrictEqual(reason);
      yield* pico.lists([other]);
      yield* settled();
      expect(page.alerts()).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("send one revoke while it is not answered, which goes on when the page closes", () =>
    Effect.gen(function* () {
      const pico = picoDouble([one]);
      const open = yield* Scope.make();
      const page = yield* show(pico.layer).pipe(Scope.provide(open));
      const answered = yield* Deferred.make<void>();
      let revoked = false;
      pico.answers.revoke = Deferred.await(answered).pipe(
        Effect.map(() => {
          revoked = true;
          return null;
        }),
      );
      yield* page.press("Revoke Test iPhone");
      yield* page.press("Revoke");
      yield* page.press("Revoking Test iPhone");
      expect(page.question()).toBeNull();
      expect(pico.calls).toHaveLength(1);
      yield* Scope.close(open, Exit.void);
      yield* Deferred.succeed(answered, undefined);
      yield* settled(() => revoked);
      expect(revoked).toBe(true);
    }).pipe(Effect.scoped),
  );
});

describe("without a relay or without pico", () => {
  it.effect(
    "shows the lines for pico.toml and no button while pico/relay is off, and the phones once it is on",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble("relay off");
        const page = yield* show(pico.layer);
        expect(page.settings()).toBe(block);
        expect(page.alerts()).toStrictEqual([
          "The paired phones could not be read: pico/relay is off",
        ]);
        expect(page.text()).toContain("If pico/relay is off");
        expect(page.text()).toContain("user/pico.toml");
        expect(page.text()).toContain("restart pico");
        expect(page.buttons()).toStrictEqual([]);
        yield* pico.turnRelayOn;
        yield* pico.lists([one]);
        yield* TestClock.adjust("2 seconds");
        yield* settled();
        expect(page.settings()).toBeNull();
        expect(page.phones()).toStrictEqual(["Test iPhone"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says pico is not connected when it opens without pico, and lists the phones once pico starts",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble("stopped");
        const page = yield* show(pico.layer);
        expect(page.text()).toBe("Loading…");
        yield* TestClock.adjust("1 second");
        yield* settled();
        expect(page.statuses()).toStrictEqual([
          "pico is not connected. The paired phones show here once it is.",
        ]);
        expect(page.settings()).toBeNull();
        yield* pico.lists([one]);
        yield* settled();
        expect(page.phones()).toStrictEqual(["Test iPhone"]);
        expect(page.text()).not.toContain("not connected");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says why the list could not be read, with the lines for pico.toml, when pico fails it, and lists the phones once it works again",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([one]);
        const page = yield* show(pico.layer);
        yield* pico.failWatch("the disk is full");
        yield* settled();
        expect(page.alerts()).toStrictEqual([
          "The paired phones could not be read: the disk is full",
        ]);
        expect(page.settings()).toBe(block);
        yield* pico.lists([one]);
        yield* TestClock.adjust("2 seconds");
        yield* settled();
        expect(page.alerts()).toStrictEqual([]);
        expect(page.phones()).toStrictEqual(["Test iPhone"]);
      }).pipe(Effect.scoped),
  );

  it.effect("shows no code again when pico/relay went off and on while one was shown", () =>
    Effect.gen(function* () {
      const pico = picoDouble([one]);
      const page = yield* show(pico.layer);
      yield* page.press("New code");
      yield* pico.turnRelayOff;
      yield* settled();
      expect(page.settings()).toBe(block);
      expect(page.code()).toBeNull();
      yield* pico.turnRelayOn;
      yield* pico.lists([one]);
      yield* TestClock.adjust("2 seconds");
      yield* settled();
      expect(page.phones()).toStrictEqual(["Test iPhone"]);
      expect(page.code()).toBeNull();
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows pico/relay's own reason and the lines for pico.toml when it makes no code, until pico comes back",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble();
        const page = yield* show(pico.layer);
        pico.answers.offer = Effect.fail(failed("no relay is set: set url"));
        yield* page.press("New code");
        expect(page.alerts()).toStrictEqual(["No code was made: no relay is set: set url"]);
        expect(page.settings()).toBe(block);
        expect(page.code()).toBeNull();
        yield* pico.lists([]);
        yield* settled();
        expect(page.alerts()).toStrictEqual([]);
        expect(page.settings()).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says pico is not connected when New code or Revoke is pressed while it is stopped",
    () =>
      Effect.gen(function* () {
        const pico = picoDouble([one]);
        const page = yield* show(pico.layer);
        pico.answers.offer = Effect.fail(offline);
        pico.answers.revoke = Effect.fail(offline);
        yield* page.press("New code");
        yield* page.press("Revoke Test iPhone");
        yield* page.press("Revoke");
        expect(page.alerts()).toStrictEqual([
          "No code was made: pico is not connected",
          "Test iPhone was not revoked: pico is not connected",
        ]);
        expect(page.settings()).toBeNull();
        expect(page.phones()).toStrictEqual(["Test iPhone"]);
      }).pipe(Effect.scoped),
  );
});
