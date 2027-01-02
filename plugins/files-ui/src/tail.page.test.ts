// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { textLimit } from "@usepico/files-ui/api";
import type { Element as DomElement, HTMLElement as DomHtml } from "happy-dom";
import { click, disk, dom, found, nth, settled, show } from "../test/page.ts";

const encode = (text: string) => new TextEncoder().encode(text);
const path = "/w/app.log";
const line = (n: number) => `line ${String(n).padStart(6, "0")} ${"x".repeat(90)}\n`;
const logOf = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, at) => line(from + at)).join("");
const concat = (a: Uint8Array, b: Uint8Array) => Uint8Array.from([...a, ...b]);

const button = (element: DomElement, name: string) =>
  element.querySelector(`button[aria-label="${name}"]`) as unknown as DomHtml | null;
const tailText = (element: DomElement) =>
  [...element.querySelectorAll('[data-testid="files-ui/tail"] [data-testid="files-ui/text"]')]
    .map((pre) => pre.textContent)
    .join("");
const gutters = (element: DomElement) =>
  [...element.querySelectorAll('[data-testid="files-ui/tail"] [data-testid="files-ui/gutter"]')]
    .map((pre) => pre.textContent)
    .join("\n");
const foot = (element: DomElement) => element.querySelector("p")?.textContent ?? "";

// What the numbers and the text of the end part must be for a file, from the file alone: the part starts at
// the first line start at or after size - 1 MiB.
const endOf = (file: Uint8Array) => {
  const at = Math.max(0, file.length - textLimit);
  const start = at === 0 ? 0 : file.indexOf(10, at) + 1;
  const before = file.slice(0, start).filter((byte) => byte === 10).length;
  return { start, firstNumber: before + 1, text: new TextDecoder().decode(file.slice(start)) };
};

const lastNumbers = (text: string, first: number) => {
  const count = text.endsWith("\n") ? text.split("\n").length - 1 : text.split("\n").length;
  return Array.from({ length: count }, (_, at) => first + at).join("\n");
};

const opened = (size: number) =>
  Effect.gen(function* () {
    const world = yield* disk;
    const file = encode(logOf(1, Math.ceil(size / 100)));
    yield* world.file(path, file);
    yield* world.state(path, found(path, file.length, 1, "v1"));
    const shown = yield* show({ path }, world);
    yield* settled(() => button(shown.element, "Go to end") !== null);
    return { world, file, ...shown };
  });

describe("the end of a large text file", () => {
  it.effect(
    "opens at the start with two buttons, and shows the end with the numbers of the whole file",
    () =>
      Effect.gen(function* () {
        const { world, file, element } = yield* opened(3 * textLimit);
        expect(foot(element)).toContain("Showing the first 1 MiB of");
        expect(button(element, "Go to start")?.textContent).toBe("Start");
        expect(button(element, "Go to end")?.textContent).toBe("End");
        click(button(element, "Go to end") as never);
        const end = endOf(file);
        yield* settled(() => tailText(element) === end.text);
        expect(gutters(element)).toBe(
          lastNumbers(end.text, end.firstNumber).split("\n").join("\n"),
        );
        expect(world.reads.map(({ offset }) => offset)).toContain(file.length - textLimit);
        expect(foot(element)).toContain("Showing the last");
        expect(world.counts.length).toBe(1);
        expect(nth(world.counts, 0).before).toBe(file.length - textLimit);
      }),
  );

  it.effect(
    "takes new lines into the last block by asking only for what follows, and does not count again",
    () =>
      Effect.gen(function* () {
        const { world, file, element } = yield* opened(3 * textLimit);
        click(button(element, "Go to end") as never);
        const first = endOf(file);
        yield* settled(() => tailText(element) === first.text);
        yield* settled(() => world.counts.length === 1);
        const grown = concat(file, encode(logOf(900_000, 900_004)));
        yield* world.file(path, grown);
        yield* world.state(path, found(path, grown.length, 2, "v2"));
        yield* settled(() => tailText(element).endsWith(line(900_004)));
        const { start } = endOf(file);
        expect(tailText(element)).toBe(new TextDecoder().decode(grown.slice(start)));
        const last = nth(world.reads, world.reads.length - 1);
        expect(last.offset).toBe(start);
        expect(last.known?.length).toBe(file.length - start);
        expect(world.counts.length).toBe(1);
      }),
  );

  it.effect(
    "shows nothing of the old content once the file is replaced, and numbers it from its own start",
    () =>
      Effect.gen(function* () {
        const { world, file, element } = yield* opened(3 * textLimit);
        click(button(element, "Go to end") as never);
        yield* settled(() => tailText(element) === endOf(file).text);
        const other = encode(logOf(500_000, 500_000 + Math.ceil((2 * textLimit) / 100)));
        yield* world.file(path, other);
        yield* world.state(path, found(path, other.length, 3, "v3"));
        const end = endOf(other);
        yield* settled(() => tailText(element) === end.text);
        expect(tailText(element)).not.toContain("line 000001");
        yield* settled(() => world.counts.length === 2);
        expect(gutters(element).split("\n")[0]).toBe(String(end.firstNumber));
      }),
  );

  it.effect("shows a file that was cut under 1 MiB whole from line 1, with no end part", () =>
    Effect.gen(function* () {
      const { world, file, element } = yield* opened(3 * textLimit);
      click(button(element, "Go to end") as never);
      yield* settled(() => tailText(element) === endOf(file).text);
      const small = encode(logOf(7, 12));
      yield* world.file(path, small);
      yield* world.state(path, found(path, small.length, 4, "v4"));
      yield* settled(() => element.querySelector('[data-testid="files-ui/tail"]') === null);
      yield* settled(() => element.textContent?.includes(line(12).trim()) === true);
      expect(element.textContent).not.toContain("Go to end");
      expect([...element.querySelectorAll("pre")].map((pre) => pre.textContent)[0]).toBe(
        "1\n2\n3\n4\n5\n6",
      );
    }),
  );

  it.effect("goes back to the start part when Start is pressed", () =>
    Effect.gen(function* () {
      const { world, file, element } = yield* opened(3 * textLimit);
      click(button(element, "Go to end") as never);
      yield* settled(() => tailText(element) === endOf(file).text);
      click(button(element, "Go to start") as never);
      yield* settled(() => element.querySelector('[data-testid="files-ui/tail"]') === null);
      expect(foot(element)).toContain("Showing the first 1 MiB of");
      expect(world.reads.at(-1)?.offset).toBeUndefined();
    }),
  );

  it.effect("stops taking lines at 2 MiB once its reader scrolled up, and says so", () =>
    Effect.gen(function* () {
      const { world, file, element } = yield* opened(3 * textLimit);
      click(button(element, "Go to end") as never);
      yield* settled(() => tailText(element) === endOf(file).text);
      const body = element.querySelector("[role=region]") as unknown as DomHtml;
      body.dispatchEvent(new dom.WheelEvent("wheel", { deltaY: -120 }) as never);
      const { start } = endOf(file);
      const grown = concat(
        file,
        encode(logOf(900_000, 900_000 + Math.ceil((3 * textLimit) / 100))),
      );
      yield* world.file(path, grown);
      yield* world.state(path, found(path, grown.length, 2, "v2"));
      yield* settled(() => foot(element).includes("Newer lines are not shown."));
      const shown = tailText(element);
      expect(shown).toBe(
        new TextDecoder()
          .decode(grown.slice(start, start + 2 * textLimit))
          .replace(/[^\n]*$/u, (tail) => tail),
      );
      expect(
        element
          .querySelector('[data-testid="files-ui/tail"] [data-testid="files-ui/gutter"]')
          ?.textContent?.split("\n")[0],
      ).toBe(String(endOf(file).firstNumber));
    }),
  );
});
