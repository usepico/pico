// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { filesUi } from "@usepico/files-ui/testing";
import type { OpenFile } from "@usepico/ui/client";
import type { Element as DomElement } from "happy-dom";
import { click, disk, found, folder, settled, show } from "../test/page.ts";

type Answer = string;

// The system's side: records each path it is asked for, and answers each ask in turn, at once or when the test
// lets it.
const system = (answers: Array<Answer | Deferred.Deferred<Answer>> = []) => {
  const asked: Array<string> = [];
  const opener: OpenFile = {
    open: (path) =>
      Effect.gen(function* () {
        asked.push(path);
        const next = answers.shift() ?? "opened";
        const answer = typeof next === "string" ? next : yield* Deferred.await(next);
        return answer === "opened" || answer === "shown-in-folder"
          ? answer
          : yield* Effect.fail(answer);
      }),
  };
  return { asked, opener };
};

const label = "Open in default app";
const buttons = (element: DomElement) =>
  [...element.querySelectorAll("button")].filter(
    (each) => each.getAttribute("aria-label") === label || each.textContent === label,
  );
const line = (element: DomElement) =>
  [...element.querySelectorAll("p[role=alert], p[role=status]")]
    .map((each) => each.textContent ?? "")
    .find((text) => text.startsWith("Could not open") || text.includes("shown in its folder"));

const binary = (path: string) =>
  ({
    _tag: "Found",
    file: { kind: "file", path, size: 5, mtime: 1, version: "5:1", content: "binary" },
  }) as const;

describe("FilePage opening a file in the system's default app", () => {
  it.effect(
    "offers the button in the middle too where no plugin shows the file, and a click asks the system for the file's absolute path once",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.state("/w/report.pdf", binary("/w/report.pdf"));
        const { asked, opener } = system();
        const { element } = yield* show({ path: "/w/report.pdf" }, world, [], undefined, opener);
        yield* settled(() => element.textContent?.includes("No plugin shows this file") === true);
        const [bar, middle, ...more] = buttons(element);
        expect(more).toStrictEqual([]);
        expect(bar?.getAttribute("title")).toBe(label);
        expect(bar?.textContent).toBe("");
        expect(middle?.textContent).toBe(label);
        expect(middle?.closest("p, div")?.textContent).toContain("No plugin shows this file");
        click(middle);
        yield* settled(() => asked.length === 1);
        yield* Effect.yieldNow;
        expect(asked).toStrictEqual(["/w/report.pdf"]);
        click(bar);
        yield* settled(() => asked.length === 2);
        expect(asked).toStrictEqual(["/w/report.pdf", "/w/report.pdf"]);
      }),
  );

  it.effect(
    "puts the button in the bar of a text file and leaves its view as it is, and asks for the path the daemon found, not the one the page was given",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        const path = '/home/ann/x/my #1 %20 "q" 报告.md';
        yield* world.file(path, "# hi");
        yield* world.state("~/x/notes.md", found(path, 4));
        const { asked, opener } = system();
        const { element } = yield* show({ path: "~/x/notes.md" }, world, [], undefined, opener);
        yield* settled(() => element.querySelector("pre") !== null);
        const [only, ...more] = buttons(element);
        expect(more).toStrictEqual([]);
        expect(element.querySelector("pre")?.textContent).toBe("1");
        expect(element.textContent).not.toContain("No plugin shows");
        click(only);
        yield* settled(() => asked.length === 1);
        expect(asked).toStrictEqual([path]);
      }),
  );

  it.effect(
    "says in one line that a file was shown in its folder, or why it could not be opened, and the button works again afterwards",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.state("/w/run.sh", found("/w/run.sh", 5));
        yield* world.file("/w/run.sh", "x");
        const { asked, opener } = system(["shown-in-folder", "it no longer exists", "opened"]);
        const { element } = yield* show({ path: "/w/run.sh" }, world, [], undefined, opener);
        yield* settled(() => buttons(element).length === 1);
        click(buttons(element)[0]);
        yield* settled(() => line(element) !== undefined);
        expect(line(element)).toBe(
          "run.sh could run as a program, so it was shown in its folder instead.",
        );
        expect(element.querySelector("p[role=status]")).not.toBeNull();
        click(buttons(element)[0]);
        yield* settled(() => element.querySelector("p[role=alert]") !== null);
        expect(line(element)).toBe("Could not open run.sh: it no longer exists.");
        click(buttons(element)[0]);
        yield* settled(() => line(element) === undefined);
        expect(asked).toHaveLength(3);
      }),
  );

  it.effect(
    "never shows the answer for one path under another, not even when the page goes back to the first, and drops the line when the page shows another path",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.state("/w/a.sh", found("/w/a.sh", 1));
        yield* world.state("/w/b.sh", found("/w/b.sh", 1));
        yield* world.file("/w/a.sh", "x");
        yield* world.file("/w/b.sh", "x");
        const first = yield* Deferred.make<Answer>();
        const second = yield* Deferred.make<Answer>();
        const { asked, opener } = system([first, second, "no app"]);
        const { element, change } = yield* show({ path: "/w/a.sh" }, world, [], undefined, opener);
        const shows = (name: string) =>
          settled(() => element.querySelector("h2")?.textContent === name);
        yield* settled(() => buttons(element).length === 1);
        for (const [at, late] of [
          [1, first],
          [2, second],
        ] as const) {
          yield* settled(() => buttons(element).length === 1);
          click(buttons(element)[0]);
          yield* settled(() => asked.length === at);
          change({ path: "/w/b.sh" });
          yield* shows("b.sh");
          yield* Deferred.succeed(late, at === 1 ? "shown-in-folder" : "it no longer exists");
          yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);
          expect(line(element)).toBeUndefined();
          change({ path: "/w/a.sh" });
          yield* shows("a.sh");
          yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);
          expect(line(element)).toBeUndefined();
        }
        change({ path: "/w/b.sh" });
        yield* shows("b.sh");
        yield* settled(() => buttons(element).length === 1);
        click(buttons(element)[0]);
        yield* settled(() => line(element) !== undefined);
        expect(line(element)).toBe("Could not open b.sh: no app.");
        change({ path: "/w/a.sh" });
        yield* shows("a.sh");
        expect(line(element)).toBeUndefined();
        change({ path: "/w/b.sh" });
        yield* shows("b.sh");
        yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);
        expect(line(element)).toBeUndefined();
      }),
  );

  it.effect(
    "takes the line of the last press away at the next press, before the system answers it",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.state("/w/a.sh", found("/w/a.sh", 1));
        yield* world.file("/w/a.sh", "x");
        const second = yield* Deferred.make<Answer>();
        const { asked, opener } = system(["no app", second]);
        const { element } = yield* show({ path: "/w/a.sh" }, world, [], undefined, opener);
        yield* settled(() => buttons(element).length === 1);
        click(buttons(element)[0]);
        yield* settled(() => line(element) !== undefined);
        click(buttons(element)[0]);
        yield* settled(() => asked.length === 2);
        yield* settled(() => line(element) === undefined);
        yield* Deferred.succeed(second, "opened");
      }),
  );

  it.effect(
    "shows only the answer to the last press: a first press that fails after a second one succeeded leaves no line",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.state("/w/a.sh", found("/w/a.sh", 1));
        yield* world.file("/w/a.sh", "x");
        const first = yield* Deferred.make<Answer>();
        const { asked, opener } = system([first, "opened"]);
        const { element } = yield* show({ path: "/w/a.sh" }, world, [], undefined, opener);
        yield* settled(() => buttons(element).length === 1);
        click(buttons(element)[0]);
        yield* settled(() => asked.length === 1);
        click(buttons(element)[0]);
        yield* settled(() => asked.length === 2);
        yield* Deferred.succeed(first, "no app");
        yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);
        expect(line(element)).toBeUndefined();
      }),
  );

  it.effect("offers no button for a folder, a missing path or an unreadable one", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.state("/w/dir", folder("/w/dir"));
      yield* world.entries("/w/dir", []);
      yield* world.state("/w/gone", { _tag: "Missing" });
      yield* world.state("/w/locked", { _tag: "Unreadable", reason: "permission denied" });
      const { opener } = system();
      for (const [path, text] of [
        ["/w/dir", "This folder is empty"],
        ["/w/gone", "No file here"],
        ["/w/locked", "Cannot open this path"],
      ] as const) {
        const { element } = yield* show({ path }, world, [], undefined, opener);
        yield* settled(() => element.textContent?.includes(text) === true);
        expect(buttons(element)).toStrictEqual([]);
      }
    }),
  );

  it.effect(
    "offers no button in a shell that cannot open files, and none while pico is away with nothing shown",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.file("/w/a.txt", "hi");
        yield* world.state("/w/a.txt", found("/w/a.txt", 2));
        const phone = yield* show({ path: "/w/a.txt" }, world);
        yield* settled(() => phone.element.querySelector("pre") !== null);
        expect(buttons(phone.element)).toStrictEqual([]);
        expect(
          [...phone.element.querySelectorAll("button")].map((each) => each.textContent),
        ).toStrictEqual(["/", "w"]);
        const away = yield* disk;
        away.away(true);
        const { opener } = system();
        const { element } = yield* show({ path: "/w/b.txt" }, away, [], undefined, opener);
        yield* settled(
          () => element.textContent?.includes("Available when connected to pico") === true,
        );
        expect(buttons(element)).toStrictEqual([]);
      }),
  );

  it.effect(
    "keeps the button while the file is shown and pico stops, since opening needs no pico",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.file("/w/a.txt", "hi");
        yield* world.state("/w/a.txt", found("/w/a.txt", 2));
        const { asked, opener } = system();
        const { element } = yield* show({ path: "/w/a.txt" }, world, [], undefined, opener);
        yield* settled(() => buttons(element).length === 1);
        world.away(true);
        yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);
        click(buttons(element)[0]);
        yield* settled(() => asked.length === 1);
        expect(asked).toStrictEqual(["/w/a.txt"]);
        expect(filesUi).toBeDefined();
      }),
  );
});
