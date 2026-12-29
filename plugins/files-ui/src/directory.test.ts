// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Element as DomElement, HTMLElement } from "happy-dom";
import { disk, dom, entry, folder, modClick, press, settled, show } from "../test/page.ts";

const rows = (element: DomElement) =>
  [...element.querySelectorAll("ul[aria-label=Entries] button")].map(
    (row) => row.querySelector("span span")?.textContent,
  );

const withFolder = Effect.gen(function* () {
  const world = yield* disk;
  yield* world.state("/w", folder("/w"));
  yield* world.entries("/w", [
    entry("b.txt", 30, "file", 5),
    entry("a10.txt", 10, "file", 9),
    entry("a2.txt", 20, "file", 1),
    entry("sub", 0, "directory", 3),
    entry(".git", 0, "directory", 3),
    entry(".env", 1, "file", 3),
  ]);
  const shown = yield* show({ path: "/w" }, world);
  yield* settled(() => rows(shown.element).length > 0);
  return { world, ...shown };
});

const sortBy = (element: DomElement, label: RegExp) =>
  (
    [...element.querySelectorAll("button")].find((each) =>
      label.test(each.getAttribute("aria-label") ?? ""),
    ) as HTMLElement
  ).click();

describe("the folder view", () => {
  it.effect(
    "lists folders first and then files by name with numbers in order, hides what starts with a dot until asked, and counts the items",
    () =>
      Effect.gen(function* () {
        const { element } = yield* withFolder;
        expect(rows(element)).toStrictEqual(["sub", "a2.txt", "a10.txt", "b.txt"]);
        expect(element.textContent).toContain("4 items");
        (
          [...element.querySelectorAll("button")].find(
            (b) => b.textContent === "Show 2 hidden",
          ) as HTMLElement
        ).click();
        yield* settled(() => rows(element).length === 6);
        expect(rows(element)).toStrictEqual([".git", "sub", ".env", "a2.txt", "a10.txt", "b.txt"]);
      }),
  );

  it.effect(
    "sorts by size and by date, and turns the order on a second press of the same header",
    () =>
      Effect.gen(function* () {
        const { element } = yield* withFolder;
        sortBy(element, /^Sort by size$/u);
        yield* settled(() => rows(element)[1] === "b.txt");
        expect(rows(element)).toStrictEqual(["sub", "b.txt", "a2.txt", "a10.txt"]);
        sortBy(element, /^Size, sorted descending$/u);
        yield* settled(() => rows(element)[3] === "b.txt");
        expect(rows(element)).toStrictEqual(["sub", "a10.txt", "a2.txt", "b.txt"]);
        sortBy(element, /^Sort by changed$/u);
        yield* settled(() => rows(element)[1] === "a10.txt" && rows(element)[2] === "b.txt");
        expect(rows(element)).toStrictEqual(["sub", "a10.txt", "b.txt", "a2.txt"]);
      }),
  );

  it.effect(
    "opens a folder in the place of its tab and a file in a new tab, and beside for Mod",
    () =>
      Effect.gen(function* () {
        const { element, opened } = yield* withFolder;
        const row = (name: string) =>
          [...element.querySelectorAll("ul[aria-label=Entries] button")].find((each) =>
            each.textContent?.startsWith(name),
          ) as HTMLElement;
        row("sub").click();
        row("a2.txt").click();
        modClick(row("b.txt"));
        yield* settled(() => opened.length === 3);
        expect(opened).toStrictEqual([
          { feature: "pico/files-ui/file-page", props: { path: "/w/sub" }, where: "replace" },
          { feature: "pico/files-ui/file-page", props: { path: "/w/a2.txt" }, where: "tab" },
          { feature: "pico/files-ui/file-page", props: { path: "/w/b.txt" }, where: "beside" },
        ]);
      }),
  );

  it.effect("keeps the tab stop on the row it was on when a row appears above it", () =>
    Effect.gen(function* () {
      const { element, world } = yield* withFolder;
      const buttons = () => [...element.querySelectorAll("ul[aria-label=Entries] button")];
      press(buttons()[0] ?? null, "ArrowDown");
      yield* settled(() => dom.document.activeElement === buttons()[1]);
      yield* world.entries("/w", [
        entry("a1.txt", 1, "file", 1),
        entry("b.txt", 30, "file", 5),
        entry("a10.txt", 10, "file", 9),
        entry("a2.txt", 20, "file", 1),
        entry("sub", 0, "directory", 3),
      ]);
      yield* settled(() => rows(element).includes("a1.txt"));
      const stops = buttons().filter((button) => button.getAttribute("tabindex") === "0");
      expect(stops.map((button) => button.querySelector("span span")?.textContent)).toStrictEqual([
        "a2.txt",
      ]);
    }),
  );

  it.effect("moves between rows with the arrow keys and goes up with Backspace", () =>
    Effect.gen(function* () {
      const ctx = yield* withFolder;
      const { element, opened } = ctx;
      const first = element.querySelector("ul[aria-label=Entries] button");
      expect(element.querySelectorAll('ul[aria-label=Entries] button[tabindex="0"]').length).toBe(
        1,
      );
      press(first, "ArrowDown");
      yield* settled(
        () =>
          dom.document.activeElement ===
          element.querySelectorAll("ul[aria-label=Entries] button")[1],
      );
      const stops = () => [
        ...element.querySelectorAll('ul[aria-label=Entries] button[tabindex="0"]'),
      ];
      yield* settled(() => stops().length === 1);
      expect(stops()[0]).toBe(element.querySelectorAll("ul[aria-label=Entries] button")[1]);
      const before = rows(element).join();
      sortBy(element, /^Sort by size$/u);
      yield* settled(() => rows(element).join() !== before);
      yield* settled(() => stops().length === 1);
      expect(stops().length).toBe(1);
      const { world } = ctx;
      yield* world.entries("/w", []);
      yield* settled(() => rows(element).length === 0);
      yield* world.entries("/w", [entry("c.txt", 1, "file", 1), entry("d.txt", 2, "file", 2)]);
      yield* settled(() => rows(element).length === 2);
      yield* settled(() => stops().length === 1);
      press(element.querySelector("ul[aria-label=Entries] button"), "Backspace");
      yield* settled(() => opened.length === 1);
      expect(opened[0]).toMatchObject({ props: { path: "/" }, where: "replace" });
    }),
  );

  it.effect("follows the entries it is given and says an empty folder is empty", () =>
    Effect.gen(function* () {
      const { element, world } = yield* withFolder;
      yield* world.entries("/w", []);
      yield* settled(() => element.textContent?.includes("This folder is empty.") === true);
    }),
  );

  it.effect(
    "writes the size of a file in bytes, kilobytes and megabytes, and draws each icon for the eye only",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.state("/w", folder("/w"));
        yield* world.entries("/w", [
          entry("a", 7),
          entry("b", 1500),
          entry("c", 15_000),
          entry("d", 1_500_000),
          entry("e", 15_000_000),
          entry("f", 2_500_000_000),
        ]);
        const { element } = yield* show({ path: "/w" }, world);
        yield* settled(() => rows(element).length === 6);
        expect(
          [...element.querySelectorAll("ul[aria-label=Entries] button")].map(
            (row) => row.querySelectorAll("span")[2]?.textContent,
          ),
        ).toStrictEqual(["7 B", "1.5 kB", "15 kB", "1.5 MB", "15 MB", "2.5 GB"]);
        const icons = [...element.querySelectorAll("svg")];
        expect(icons.length).toBe(7);
        expect(icons.map((icon) => icon.querySelector("use")?.getAttribute("href"))).toContain(
          "#pico-icon-chevron-up",
        );
        expect(icons.every((icon) => icon.getAttribute("aria-hidden") === "true")).toBe(true);
      }),
  );
});
