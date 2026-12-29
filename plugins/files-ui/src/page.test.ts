// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { filesUi } from "@usepico/files-ui/testing";
import type { Element as DomElement, HTMLElement } from "happy-dom";
import { click, entry, nth, disk, dom, found, folder, settled, show } from "../test/page.ts";

const lines = (element: DomElement) =>
  [...element.querySelectorAll("pre")].map((each) => each.textContent);

describe("FilePage", () => {
  it.effect("shows the path as buttons that go up and the text of a file beside line numbers", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.file("/w/a.txt", "one\ntwo\n");
      yield* world.state("/w/a.txt", found("/w/a.txt", 8));
      const { element, opened } = yield* show({ path: "/w/a.txt" }, world);
      yield* settled(() => element.querySelector("pre") !== null);
      expect([...element.querySelectorAll("nav button")].map((b) => b.textContent)).toStrictEqual([
        "/",
        "w",
      ]);
      expect(element.querySelector("h2")?.textContent).toBe("a.txt");
      expect(lines(element)).toStrictEqual(["1\n2", "one\ntwo\n"]);
      expect(element.querySelector("pre")?.getAttribute("aria-hidden")).toBe("true");
      click(element.querySelectorAll("nav button")[1]);
      yield* settled(() => opened.length === 1);
      expect(opened).toStrictEqual([
        { feature: "pico/files-ui/file-page", props: { path: "/w" }, where: "replace" },
      ]);
    }),
  );

  it.effect("marks the lines it was opened at, and scrolls to them", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.file("/w/a.txt", "1\n2\n3\n4\n5\n");
      yield* world.state("/w/a.txt", found("/w/a.txt", 10));
      const scrolled: Array<unknown> = [];
      const prototype = Object.getPrototypeOf(dom.document.createElement("div"));
      prototype.scrollIntoView = function (this: unknown) {
        scrolled.push(this);
      };
      world.hold(true);
      const { element, change } = yield* show(
        { path: "/w/a.txt", line: { from: 2, to: 4 } },
        world,
      );
      yield* settled(() => world.held.length === 1);
      yield* nth(world.held, 0).answer(new TextEncoder().encode("1\n2\n3\n4\n5\n"));
      yield* settled(() => element.querySelector("[data-lines]") !== null);
      const mark = element.querySelector("[data-lines]") as HTMLElement;
      expect([mark.dataset.lines, mark.style.top, mark.style.height]).toStrictEqual([
        "2-4",
        "22px",
        "60px",
      ]);
      expect(scrolled).toStrictEqual([mark]);
      change({ path: "/w/a.txt", line: { from: 4, to: 5 } });
      yield* settled(() => scrolled.length === 2);
      expect((element.querySelector("[data-lines]") as HTMLElement).dataset.lines).toBe("4-5");
    }),
  );

  it.effect(
    "reads the text again when the file changes, keeps the old text meanwhile, and shows the answer of the last read when two finish out of order",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.file("/w/a.txt", "old");
        yield* world.state("/w/a.txt", found("/w/a.txt", 3, 1));
        const { element } = yield* show({ path: "/w/a.txt" }, world);
        yield* settled(() => lines(element)[1] === "old");
        world.hold(true);
        yield* world.state("/w/a.txt", found("/w/a.txt", 5, 2));
        yield* settled(() => world.held.length === 1);
        expect(lines(element)[1]).toBe("old");
        yield* world.state("/w/a.txt", found("/w/a.txt", 5, 3));
        yield* settled(() => world.held.length === 2);
        const encoded = new TextEncoder();
        yield* nth(world.held, 1).answer(encoded.encode("newer"));
        yield* settled(() => lines(element)[1] === "newer");
        yield* nth(world.held, 0).answer(encoded.encode("stale"));
        yield* TestClock.adjust("10 millis");
        expect(lines(element)[1]).toBe("newer");
      }),
  );

  it.effect(
    "says a file is missing with a way to the nearest folder, and shows it again once it exists",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.state("/w/a/b.txt", { _tag: "Missing" });
        yield* world.state("/w/a", { _tag: "Missing" });
        yield* world.state("/w", folder("/w"));
        yield* world.entries("/w", []);
        const { element, opened } = yield* show({ path: "/w/a/b.txt" }, world);
        yield* settled(() => element.textContent?.includes("Open w") === true);
        expect(element.textContent).toContain("No file here");
        expect(element.textContent).toContain("/w/a/b.txt does not exist");
        click(element.querySelector("button[class*=action]"));
        yield* settled(() => opened.length === 1);
        expect(opened[0]).toMatchObject({ props: { path: "/w" }, where: "replace" });
        yield* world.file("/w/a/b.txt", "back");
        yield* world.state("/w/a/b.txt", found("/w/a/b.txt", 4));
        yield* settled(() => lines(element)[1] === "back");
      }),
  );

  it.effect("says why a path cannot be read and that no plugin shows a binary file", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.state("/w/x", { _tag: "Unreadable", reason: "permission denied" });
      const { element } = yield* show({ path: "/w/x" }, world);
      yield* settled(() => element.textContent?.includes("permission denied") === true);
      expect(element.textContent).toContain("/w/x cannot be read: permission denied.");
      yield* world.state("/w/b.bin", {
        _tag: "Found",
        file: { kind: "file", path: "/w/b.bin", size: 4, mtime: 1, content: "binary" },
      });
      const binary = yield* show({ path: "/w/b.bin" }, world);
      yield* settled(
        () => binary.element.textContent?.includes("No plugin shows this file") === true,
      );
      expect(binary.element.textContent).toContain("b.bin is not text or an image");
    }),
  );

  it.effect("shows the first 1 MiB of a larger file and says so", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      const big = new TextEncoder().encode(`${"x".repeat(1024 * 1024 - 1)}€€`);
      yield* world.file("/w/big.txt", big);
      yield* world.state("/w/big.txt", found("/w/big.txt", big.length));
      const { element } = yield* show({ path: "/w/big.txt" }, world);
      yield* settled(() => lines(element).length === 2);
      expect(world.reads).toStrictEqual([{ path: "/w/big.txt", length: 1024 * 1024 }]);
      expect(element.querySelector('[role="status"]')?.textContent).toBe(
        "Showing the first 1 MiB of 1 MiB.",
      );
      expect(lines(element)[1]).toBe("x".repeat(1024 * 1024 - 1));
    }),
  );

  it.effect("says pico is away and asks again each second, and says why a read failed", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.file("/w/a.txt", "hi");
      yield* world.state("/w/a.txt", found("/w/a.txt", 2));
      world.hold(true);
      const { element } = yield* show({ path: "/w/a.txt" }, world);
      yield* settled(() => world.held.length === 1);
      yield* nth(world.held, 0).answer({ _tag: "Offline", reason: "not connected" });
      yield* settled(
        () => element.textContent?.includes("Available when connected to pico") === true,
      );
      yield* TestClock.adjust("1 second");
      yield* settled(() => world.held.length === 2);
      yield* nth(world.held, 1).answer({
        _tag: "Failed",
        message: "cannot read /w/a.txt: permission denied",
      });
      yield* settled(
        () =>
          element.textContent?.includes(
            "The file could not be read: cannot read /w/a.txt: permission denied",
          ) === true,
      );
    }),
  );

  it.effect("stops following while its tab is hidden, and follows again when it shows", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.state("/w", folder("/w"));
      yield* world.entries("/w", [entry("a.txt")]);
      const { element } = yield* show({ path: "/w" }, world);
      yield* settled(() => world.open.listing === 1 && world.open.watching === 1);
      element.style.display = "none";
      yield* settled(() => world.open.listing === 0 && world.open.watching === 0);
      expect(element.textContent).toContain("a.txt");
      element.style.display = "";
      yield* settled(() => world.open.listing === 1 && world.open.watching === 1);
    }),
  );

  it.effect(
    "says pico is away while nothing has come from it, and shows the file once it answers",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        world.away(true);
        const { element } = yield* show({ path: "/w/a.txt" }, world);
        yield* TestClock.adjust("1 second");
        yield* settled(
          () => element.textContent?.includes("Available when connected to pico") === true,
        );
        world.away(false);
        yield* world.file("/w/a.txt", "back");
        yield* world.state("/w/a.txt", found("/w/a.txt", 4));
        yield* settled(() => lines(element)[1] === "back");
        expect(element.textContent).not.toContain("Available when connected");
      }),
  );

  it.effect("names its tab by the last segment of its path", () =>
    Effect.gen(function* () {
      const [title] = filesUi.titles;
      const named = yield* Stream.runHead(
        title?.of === undefined
          ? Stream.empty
          : typeof title.of === "string"
            ? Stream.succeed(title.of)
            : (title.of({ path: "/w/a.txt" }) as Stream.Stream<string>),
      );
      expect(Option.getOrNull(named)).toBe("a.txt");
    }),
  );
});
