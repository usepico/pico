// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  fieldText,
  messageField,
  pressEnter,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import { daemonDouble, fileOf, ownPicker, pick, refusals, show } from "../test/composer.ts";

const s1 = sessionId(1);

const composer = (picker?: typeof ownPicker) =>
  Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    const { element } = yield* show(daemon, s1, picker);
    yield* settled(() => messageField(element) !== null);
    const field = messageField(element);
    if (field === null) throw new Error("no message field");
    const send = (text: string) =>
      Effect.gen(function* () {
        const nth = daemon.sent.length;
        typeInto(field, text);
        yield* settled(() => fieldText(field) === text);
        pressEnter(field, {});
        yield* settled(() => daemon.sent.length > nth);
        return daemon.sent[nth]?.text;
      });
    const alerts = () =>
      [...element.querySelectorAll('[role="alert"]')].map(({ textContent }) => textContent);
    const own = () => element.querySelector('form [aria-label="Own picker"] p')?.textContent;
    return { element, field, send, alerts, own };
  });

describe("the model picker in the composer", () => {
  it.effect("is left out while no plugin shows one, without an error, and messages are sent", () =>
    Effect.gen(function* () {
      const { element, send, alerts, own } = yield* composer();
      expect([own(), alerts()]).toStrictEqual([undefined, []]);
      const buttons = [...element.querySelectorAll("form button")];
      expect(buttons.map(({ textContent }) => textContent)).toStrictEqual(["Send"]);
      expect(yield* send("hello")).toBe("hello");
      expect(alerts()).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "is the one a plugin shows, for the composer's session, and what it reports stands as an alert until it reports null, while the draft and the refused files stay and messages are sent",
    () =>
      Effect.gen(function* () {
        const { element, field, send, alerts, own } = yield* composer(ownPicker);
        yield* settled(() => own() !== undefined);
        expect(own()).toBe(s1);
        typeInto(field, "a draft");
        pick(element, [fileOf("notes.txt", "text/plain")]);
        yield* settled(() => alerts().length === 1);
        const [refused] = refusals(element);
        expect(refused).toContain("notes.txt");

        click(element, '[aria-label="Report acme is down"]');
        yield* settled(() => alerts().length === 2);
        expect(alerts()).toStrictEqual([refused, "acme is down"]);
        expect(fieldText(field)).toBe("a draft");

        click(element, '[aria-label="Report null"]');
        yield* settled(() => alerts().length === 1);
        expect(alerts()).toStrictEqual([refused]);
        expect(yield* send("hello")).toBe("hello");
      }).pipe(Effect.scoped),
  );
});
