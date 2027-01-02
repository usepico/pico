// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  fieldText,
  messageField,
  pressEnter,
  referenceOf,
  sessionId,
  settled,
  typeInto,
} from "@usepico/composer-ui/testing";
import type { Element, HTMLElement } from "happy-dom";
import {
  attached,
  daemonDouble,
  fileOf,
  objectUrls,
  paste,
  pick,
  refusals,
  show,
  unsent,
} from "../test/composer.ts";

const s1 = sessionId(1);

const refs = (...names: ReadonlyArray<string>) =>
  names.map((name) => referenceOf({ session: s1, data: new TextEncoder().encode(name) }));

const ulid = expect.stringMatching(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u);

const offline = { _tag: "Offline", reason: "pico/server stopped" } as const;
const broken = { _tag: "Failed", message: "the image could not be decoded" } as const;

const composer = Effect.gen(function* () {
  const live = yield* objectUrls;
  const daemon = yield* daemonDouble;
  const { element, close, unload, field } = yield* show(daemon, s1);
  return { live, daemon, element, close, unload, field, send: () => pressEnter(field, {}) };
});

const holds = (element: Element, names: ReadonlyArray<string>) =>
  settled(() => attached(element).join() === names.join());

describe("images in the composer", () => {
  it.effect(
    "show by their file names as soon as they are picked or pasted, are added to the session once each, and go with the text in the order attached; the composer is empty after, and gives their files up",
    () =>
      Effect.gen(function* () {
        const { live, daemon, element, field, send } = yield* composer;
        pick(element, [fileOf("b.png"), fileOf("a.jpg", "image/jpeg")]);
        yield* holds(element, ["b.png", "a.jpg"]);
        paste(element, [fileOf("c.gif", "image/gif"), fileOf("d.webp", "image/webp")]);
        yield* settled(() => daemon.added.length === 4);
        expect(attached(element)).toStrictEqual(["b.png", "a.jpg", "c.gif", "d.webp"]);
        const urls = [...element.querySelectorAll("img")].map((image) => image.getAttribute("src"));
        expect(urls).toStrictEqual([...live.keys()]);
        expect([daemon.added.toSorted(), daemon.sent]).toStrictEqual([
          ["a.jpg", "b.png", "c.gif", "d.webp"],
          [],
        ]);

        typeInto(field, "why is it crooked?");
        yield* settled(() => fieldText(field) !== "");
        send();
        yield* settled(() => daemon.sent.length > 0 && live.size === 0);
        expect(daemon.sent).toStrictEqual([
          {
            session: s1,
            id: ulid,
            text: "why is it crooked?",
            images: refs("b.png", "a.jpg", "c.gif", "d.webp"),
          },
        ]);
        expect([fieldText(field), attached(element), live.size, daemon.added.length]).toStrictEqual(
          ["", [], 0, 4],
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are each removed by a button named for the file, which moves the focus to the message field; a removed image is not sent and its file is given up",
    () =>
      Effect.gen(function* () {
        const { live, daemon, element, field, send } = yield* composer;
        pick(element, [fileOf("a.png"), fileOf("b.png"), fileOf("c.png")]);
        yield* holds(element, ["a.png", "b.png", "c.png"]);
        const remove = element.querySelector('button[aria-label="Remove b.png"]');
        (remove as HTMLElement | null)?.focus();
        click(element, 'button[aria-label="Remove b.png"]');
        yield* holds(element, ["a.png", "c.png"]);
        yield* settled(() => live.size === 2 && element.ownerDocument.activeElement === field);
        expect(attached(element)).toStrictEqual(["a.png", "c.png"]);
        expect([...live.values()]).toStrictEqual(["a.png", "c.png"]);
        expect(element.ownerDocument.activeElement).toBe(field);
        send();
        yield* settled(() => daemon.sent.length > 0);
        expect(daemon.sent.map(({ images }) => images)).toStrictEqual([refs("a.png", "c.png")]);
      }).pipe(Effect.scoped),
  );

  it.effect("go without a text, and a text of only spaces beside them goes as an empty one", () =>
    Effect.gen(function* () {
      const { daemon, element, field, send } = yield* composer;
      send();
      pick(element, [fileOf("a.png")]);
      yield* holds(element, ["a.png"]);
      send();
      yield* settled(() => daemon.sent.length === 1);
      pick(element, [fileOf("b.png")]);
      yield* holds(element, ["b.png"]);
      typeInto(field, "  \n ");
      yield* settled(() => fieldText(field) !== "");
      send();
      yield* settled(() => daemon.sent.length === 2);
      expect(daemon.sent).toStrictEqual([
        { session: s1, id: ulid, text: "", images: refs("a.png") },
        { session: s1, id: ulid, text: "", images: refs("b.png") },
      ]);
      expect(fieldText(field)).toBe("");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "that pico stopped before it answered stay attached with no line, as pico may have kept them, and go on being sent",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* composer;
        yield* daemon.failAddNext({
          _tag: "Failed",
          message: "pico/images/add did not run, because pico is shutting down",
          mayHaveRun: true,
        });
        pick(element, [fileOf("a.png")]);
        yield* settled(() => daemon.added.length === 1);
        yield* settled(() => false);
        expect(attached(element)).toStrictEqual(["a.png"]);
        expect(refusals(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that are refused go with a line each that says why, while the text and the other images stay; the next attach and the next send clear the lines",
    () =>
      Effect.gen(function* () {
        const { live, daemon, element, field, send } = yield* composer;
        const pdf = "x.pdf is not a supported image type. Attach PNG, JPEG, GIF or WebP images.";
        typeInto(field, "look");
        yield* settled(() => fieldText(field) === "look");
        pick(element, [fileOf("a.png")]);
        yield* settled(() => daemon.added.length === 1);
        yield* daemon.failAddNext(broken);
        pick(element, [
          fileOf("x.pdf", "application/pdf"),
          fileOf("bad.png"),
          fileOf("notes", ""),
          fileOf("b.png"),
        ]);
        yield* settled(() => refusals(element).length === 3 && daemon.added.length === 3);
        expect(refusals(element)).toStrictEqual([
          pdf,
          "notes is not a supported image type. Attach PNG, JPEG, GIF or WebP images.",
          "bad.png could not be attached: the image could not be decoded",
        ]);
        expect([fieldText(field), attached(element), [...live.values()]]).toStrictEqual([
          "look",
          ["a.png", "b.png"],
          ["a.png", "b.png"],
        ]);

        paste(element, [fileOf("c.png")]);
        yield* settled(() => refusals(element).length === 0);
        expect(refusals(element)).toStrictEqual([]);
        pick(element, [fileOf("x.pdf", "application/pdf")]);
        yield* settled(() => refusals(element).length === 1);
        expect(refusals(element)).toStrictEqual([pdf]);
        send();
        yield* settled(() => daemon.sent.length === 1);
        expect(refusals(element)).toStrictEqual([]);
        expect(daemon.sent[0]?.images).toStrictEqual(refs("a.png", "b.png", "c.png"));

        pick(element, [fileOf("x.pdf", "application/pdf")]);
        yield* settled(() => refusals(element).length === 1);
        expect(refusals(element)).toStrictEqual([pdf]);
        send();
        yield* settled(() => refusals(element).length === 0);
        expect([refusals(element), daemon.sent.length]).toStrictEqual([[], 1]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "attached while pico is offline stay, show with the message that could not be sent, and are added and sent once by Retry with the same id; Discard gives the files up",
    () =>
      Effect.gen(function* () {
        const { live, daemon, element, field, send } = yield* composer;
        yield* daemon.failAddNext(offline);
        pick(element, [fileOf("a.png")]);
        yield* settled(() => daemon.added.length === 1);
        pick(element, [fileOf("b.png")]);
        yield* settled(() => daemon.added.length === 2);
        expect([attached(element), refusals(element)]).toStrictEqual([["a.png", "b.png"], []]);

        yield* daemon.failAddNext(offline);
        typeInto(field, "look");
        yield* settled(() => fieldText(field) === "look");
        send();
        yield* settled(() => unsent(element).length === 1);
        const message = {
          lines: ["Sending failed: pico/server stopped", "look"],
          images: ["a.png", "b.png"],
        };
        expect([unsent(element), attached(element), daemon.sent]).toStrictEqual([
          [message],
          [],
          [],
        ]);

        yield* daemon.answerNext(offline);
        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => daemon.sent.length === 1 && unsent(element).length === 1);
        expect(unsent(element)).toStrictEqual([message]);
        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => daemon.sent.length === 2 && live.size === 0);
        expect(daemon.added).toStrictEqual(["a.png", "b.png", "a.png", "a.png"]);
        expect(daemon.sent[0]?.images).toStrictEqual(refs("a.png", "b.png"));
        expect(daemon.sent[1]).toStrictEqual(daemon.sent[0]);
        expect([unsent(element), live.size]).toStrictEqual([[], 0]);

        pick(element, [fileOf("c.png")]);
        yield* holds(element, ["c.png"]);
        yield* daemon.answerNext(offline);
        send();
        yield* settled(() => unsent(element).length === 1);
        expect(unsent(element)).toStrictEqual([
          { lines: ["Sending failed: pico/server stopped"], images: ["c.png"] },
        ]);
        expect([...live.values()]).toStrictEqual(["c.png"]);
        click(element, '[aria-label="Unsent message"] button:last-of-type');
        yield* settled(() => live.size === 0);
        expect([unsent(element), live.size, daemon.sent.length]).toStrictEqual([[], 0, 3]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "that pico refuses only when the message is sent leave it unsent with the rest, which Retry sends; when nothing is left of the message, only the reason stays",
    () =>
      Effect.gen(function* () {
        const { live, daemon, element, field, send } = yield* composer;
        const why = "bad.png could not be attached: the image could not be decoded";
        yield* daemon.failAddNext(offline);
        pick(element, [fileOf("bad.png")]);
        yield* settled(() => daemon.added.length === 1);
        pick(element, [fileOf("a.png")]);
        yield* settled(() => daemon.added.length === 2);
        typeInto(field, "look");
        yield* settled(() => fieldText(field) === "look");
        yield* daemon.failAddNext(broken);
        send();
        yield* settled(() => unsent(element).length === 1 && live.size === 1);
        expect(unsent(element)).toStrictEqual([
          { lines: [`Sending failed: ${why}`, "look"], images: ["a.png"] },
        ]);
        expect([daemon.sent, [...live.values()]]).toStrictEqual([[], ["a.png"]]);
        click(element, '[aria-label="Unsent message"] button');
        yield* settled(() => daemon.sent.length === 1);
        expect(daemon.sent).toStrictEqual([
          { session: s1, id: ulid, text: "look", images: refs("a.png") },
        ]);

        yield* daemon.failAddNext(offline);
        pick(element, [fileOf("bad.png")]);
        yield* settled(() => daemon.added.length === 4);
        yield* daemon.failAddNext(broken);
        send();
        yield* settled(() => refusals(element).length === 1);
        expect([refusals(element), unsent(element), daemon.sent.length]).toStrictEqual([
          [why],
          [],
          1,
        ]);
        yield* settled(() => live.size === 0);
        expect(live.size).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "insert the text pasted with them into the message field, except the names of the pasted files, and a paste without files only inserts its text",
    () =>
      Effect.gen(function* () {
        const { element } = yield* composer;
        const [a, b] = [fileOf("a.png"), fileOf("b.png")];
        expect(paste(element, [a], "a caption")).toBe("a caption");
        expect(paste(element, [a, b], "a.png\ncaption")).toBe("a captiona.png\ncaption");
        yield* holds(element, ["a.png", "a.png", "b.png"]);
        expect(paste(element, [], "only text")).toBe("a captiona.png\ncaptiononly text");
        const text = "a captiona.png\ncaptiononly text";
        expect(paste(element, [a])).toBe(text);
        for (const line of ["\n", "\r", "\r\n"])
          expect(paste(element, [a, b], `a.png${line}b.png`)).toBe(text);
        const all = ["a.png", "a.png", "b.png", "a.png"];
        yield* holds(element, [...all, ...Array(3).fill(["a.png", "b.png"]).flat()]);
        expect(attached(element)).toHaveLength(10);

        pick(element, [fileOf("x.pdf", "application/pdf")]);
        yield* settled(() => refusals(element).length === 1);
        paste(element, [], "only text");
        yield* settled(() => refusals(element).length === 0);
        expect(refusals(element)).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are refused as an animated WebP by the window when too large to send as they are",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* composer;
        const dance = new Uint8Array(13 * 1024 * 1024);
        dance.set(new TextEncoder().encode("RIFF\0\0\0\0WEBPVP8X"));
        dance[20] = 0x02;
        pick(element, [new File([dance], "dance.webp", { type: "image/webp" })]);
        yield* settled(() => refusals(element).length === 1);
        expect(refusals(element)).toStrictEqual([
          "dance.webp could not be attached: the image is an animated WebP, which pico cannot decode; convert it to PNG first",
        ]);
        expect([attached(element), daemon.added]).toStrictEqual([[], []]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hold back the messages submitted after theirs until pico has them, so that messages go in the order submitted",
    () =>
      Effect.gen(function* () {
        const { daemon, element, field, send } = yield* composer;
        const submit = (text: string) =>
          Effect.gen(function* () {
            typeInto(field, text);
            yield* settled(() => fieldText(field) === text);
            send();
            yield* settled(() => fieldText(field) === "");
          });
        const answerAdd = yield* daemon.holdAddNext;
        pick(element, [fileOf("a.png")]);
        yield* holds(element, ["a.png"]);
        yield* submit("first");
        yield* submit("second");
        yield* submit("third");
        yield* settled(() => daemon.sent.length > 0);
        expect(daemon.sent).toStrictEqual([]);
        yield* answerAdd;
        yield* settled(() => daemon.sent.length === 3);
        expect(daemon.sent).toStrictEqual([
          { session: s1, id: ulid, text: "first", images: refs("a.png") },
          { session: s1, id: ulid, text: "second" },
          { session: s1, id: ulid, text: "third" },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "still go with their messages in order when pico/composer-ui leaves the window while pico adds them, and their files are given up",
    () =>
      Effect.gen(function* () {
        const { live, daemon, element, close, unload, field, send } = yield* composer;
        const answerAdd = yield* daemon.holdAddNext;
        for (const name of ["a.png", "b.png"]) {
          pick(element, [fileOf(name)]);
          yield* holds(element, [name]);
          typeInto(field, `look at ${name}`);
          yield* settled(() => fieldText(field) !== "");
          send();
          yield* settled(() => fieldText(field) === "");
        }
        expect([daemon.added, daemon.sent, messageField(element)]).toStrictEqual([
          ["a.png", "b.png"],
          [],
          field,
        ]);
        close();
        yield* unload;
        expect(live.size).toBe(0);
        yield* answerAdd;
        yield* settled(() => daemon.sent.length === 2);
        expect(messageField(element)).toBe(null);
        expect(daemon.sent).toStrictEqual([
          { session: s1, id: ulid, text: "look at a.png", images: refs("a.png") },
          { session: s1, id: ulid, text: "look at b.png", images: refs("b.png") },
        ]);
        expect(live.size).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "give their files up when the composer goes away, also those of a message it could not send",
    () =>
      Effect.gen(function* () {
        const { live, daemon, element, close, send } = yield* composer;
        yield* daemon.answerNext(offline);
        pick(element, [fileOf("a.png")]);
        yield* holds(element, ["a.png"]);
        send();
        yield* settled(() => unsent(element).length === 1);
        pick(element, [fileOf("b.png")]);
        yield* holds(element, ["b.png"]);
        expect([...live.values()]).toStrictEqual(["a.png", "b.png"]);
        close();
        yield* settled(() => live.size === 0);
        expect(live.size).toBe(0);
      }).pipe(Effect.scoped),
  );
});
