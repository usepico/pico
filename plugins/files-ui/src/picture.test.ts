// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import type { Element } from "happy-dom";
import { readLimit } from "@usepico/files-ui/api";
import { browser, pdf, pngOf, viewport } from "../test/pictures.ts";
import { disk, diskOver, quiet, settled, showPictures } from "../test/page.ts";

const png = pngOf(40, 20);
const other = pngOf(10, 30);
const cutPng = Uint8Array.from([...png.slice(0, -1), 0xff]);

const picture = (
  path: string,
  size: number,
  version = `${size}`,
  dimensions: { readonly width: number; readonly height: number } | undefined = {
    width: 40,
    height: 20,
  },
  content: "text" | "image" | "binary" = "image",
) => ({
  _tag: "Found" as const,
  file: {
    kind: "file" as const,
    path,
    size,
    mtime: 1,
    version,
    content,
    ...(dimensions === undefined ? {} : { dimensions }),
  },
});

const frames = (element: Element) => [
  ...element.querySelectorAll('[data-testid="files-ui/picture"]'),
];
const imgs = (element: Element) => [...element.querySelectorAll("img")];
const dock = "/w/img/dock.png";

const withDock = Effect.gen(function* () {
  const screen = yield* viewport;
  const { live, revoked } = yield* browser;
  const world = yield* disk;
  yield* world.file(dock, png);
  yield* world.state(dock, picture(dock, png.length, "v1"));
  return { screen, live, revoked, world };
});

describe("a picture in a text", () => {
  it.effect(
    "reserves the box of the size the file says at once, reads nothing while it is far from view, and draws the file with the alt text once it is near",
    () =>
      Effect.gen(function* () {
        const { screen, live, world } = yield* withDock;
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element)[0]?.querySelector('[aria-busy="true"]') != null);
        const box = frames(element)[0]?.querySelector("span") as unknown as HTMLElement;
        expect(box.style.width).toBe("40px");
        expect(box.style.aspectRatio).toBe("40 / 20");
        yield* quiet;
        expect(world.reads).toStrictEqual([]);

        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        expect(imgs(element)[0]?.getAttribute("alt")).toBe("Dock");
        expect(live.get(imgs(element)[0]?.getAttribute("src") ?? "")?.type).toBe("image/png");
        expect(world.reads).toStrictEqual([{ path: dock, length: readLimit }]);
      }),
  );

  it.effect(
    "reads nothing of a picture that is near for less than 200 ms, as when the page scrolls past it",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        const frame = frames(element)[0] as Element;
        screen.near(frame, true);
        yield* Effect.forEach(Array.from({ length: 20 }), () =>
          Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")),
        );
        screen.near(frame, false);
        yield* TestClock.adjust("2 seconds");
        expect(world.reads).toStrictEqual([]);
        screen.near(frame, true);
        yield* settled(() => imgs(element).length === 1);
        expect(world.reads.length).toBe(1);
      }),
  );

  it.effect(
    "gives the bytes up and revokes their URL when the picture is far again, keeping its box",
    () =>
      Effect.gen(function* () {
        const { screen, live, world } = yield* withDock;
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        const frame = frames(element)[0] as Element;
        screen.near(frame, true);
        yield* settled(() => imgs(element).length === 1);
        screen.near(frame, false);
        yield* settled(() => imgs(element).length === 0);
        yield* TestClock.adjust("7 seconds");
        expect([...live.keys()]).toStrictEqual([]);
        expect(frame.querySelector("span")?.getAttribute("style")).toContain("40px");
      }),
  );

  it.effect(
    "says why a picture is not drawn, after its alt text, and keeps drawing the others",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        const set = (path: string, state: Parameters<typeof world.state>[1], bytes = png) =>
          Effect.andThen(world.file(path, bytes), world.state(path, state));
        yield* set("/w/none.png", { _tag: "Missing" });
        yield* set("/w/locked.png", {
          _tag: "Unreadable",
          reason: "permission denied",
        });
        yield* set("/w/dir", {
          _tag: "Found",
          file: { kind: "directory", path: "/w/dir" },
        });
        yield* set("/w/a.pdf", picture("/w/a.pdf", 9, "v", undefined, "binary"), pdf());
        yield* set("/w/cut.png", picture("/w/cut.png", cutPng.length), cutPng);
        yield* set("/w/huge.png", picture("/w/huge.png", readLimit + 630, "h", undefined));
        const list = [
          "/w/none.png",
          "/w/locked.png",
          "/w/dir",
          "/w/a.pdf",
          "/w/cut.png",
          "/w/huge.png",
          dock,
        ];
        const { element } = yield* showPictures(
          list.map((path) => ({ path, alt: path.slice(3) })),
          world,
        );
        yield* settled(() => frames(element).length === 7);
        for (const frame of frames(element)) screen.near(frame, true);
        yield* settled(() => imgs(element).length === 1);
        yield* settled(() =>
          frames(element).every((frame, at) => at === 6 || frame.textContent !== ""),
        );
        expect(frames(element).map((frame) => frame.textContent)).toStrictEqual([
          "none.png (file not found)",
          "locked.png (cannot be read: permission denied)",
          "dir (not an image)",
          "a.pdf (not an image)",
          "cut.png (contains errors)",
          "huge.png (more than 20 MiB)",
          "",
        ]);
        expect(world.reads.map(({ path }) => path).toSorted()).toStrictEqual(["/w/cut.png", dock]);
        expect(element.querySelectorAll('[role="alert"], [role="status"]').length).toBe(0);
      }),
  );

  it.effect(
    "shows the alt text as a link to the file's page, and as plain text inside a link",
    () =>
      Effect.gen(function* () {
        const { world, screen } = yield* withDock;
        yield* world.state("/w/none.png", { _tag: "Missing" });
        const { element, opened } = yield* showPictures(
          [
            { path: "/w/none.png", alt: "one" },
            { path: "/w/none.png", alt: "two", inLink: true },
          ],
          world,
        );
        yield* settled(() => element.querySelectorAll('[role="link"]').length === 1);
        for (const frame of frames(element)) screen.near(frame, true);
        yield* settled(() => element.textContent === "one (file not found)two (file not found)");
        (element.querySelector('[role="link"]') as unknown as HTMLElement).click();
        yield* settled(() => opened.length === 1);
        expect(opened[0]).toMatchObject({
          feature: "pico/files-ui/file-page",
          props: { path: "/w/none.png" },
        });
      }),
  );

  it.effect(
    "keeps a picture, and reads nothing again, when its view is replaced by another one at another key",
    () =>
      Effect.gen(function* () {
        const { screen, world, revoked } = yield* withDock;
        const { element, change } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        const src = imgs(element)[0]?.getAttribute("src");
        yield* quiet;
        const reads = world.reads.length;
        yield* world.file("/w/new.png", other);
        yield* world.state("/w/new.png", picture("/w/new.png", other.length));
        change([
          { path: "/w/new.png", alt: "New" },
          { path: dock, alt: "Dock" },
        ]);
        yield* settled(() => frames(element).length === 2);
        for (const frame of frames(element)) screen.near(frame, true);
        yield* quiet;
        yield* settled(() => imgs(element).length === 2);
        yield* quiet;
        expect(imgs(element)[1]?.getAttribute("src")).toBe(src);
        expect(world.reads.slice(reads).map(({ path }) => path)).toStrictEqual(["/w/new.png"]);
        expect(revoked).toStrictEqual([]);
      }),
  );

  it.effect(
    "never draws one path's picture for another, whichever way the view's path changes",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        const second = "/w/img/second.png";
        yield* world.file(second, other);
        yield* world.state(second, picture(second, other.length, "s1"));
        const { element, change } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        const first = imgs(element)[0]?.getAttribute("src");
        world.hold(true);
        change([{ path: second, alt: "Second" }]);
        yield* quiet;
        expect(imgs(element).map((each) => each.getAttribute("src"))).not.toContain(first);
        world.hold(false);
      }),
  );

  it.effect(
    "keeps the old picture while the new version loads and is checked, then swaps and revokes the old URL",
    () =>
      Effect.gen(function* () {
        const { screen, world, revoked, live } = yield* withDock;
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        const before = imgs(element)[0]?.getAttribute("src");
        world.hold(true);
        yield* world.state(dock, picture(dock, other.length, "v2", { width: 10, height: 30 }));
        yield* settled(() => world.held.length === 1);
        expect(imgs(element)[0]?.getAttribute("src")).toBe(before);
        expect(frames(element)[0]?.querySelector("span")?.getAttribute("style")).toContain("40px");
        yield* world.held[0]?.answer(other) ?? Effect.void;
        yield* settled(() => imgs(element)[0]?.getAttribute("src") !== before);
        expect(frames(element)[0]?.querySelector("span")?.getAttribute("style")).toContain("10px");
        expect(revoked).toStrictEqual([]);
        yield* TestClock.adjust("2 seconds");
        expect(revoked).toStrictEqual([before]);
        expect([...live.keys()]).toStrictEqual([imgs(element)[0]?.getAttribute("src")]);
      }),
  );

  it.effect(
    "draws no object URL that is revoked, when its tab is hidden for longer than an entry is kept and shown again",
    () =>
      Effect.gen(function* () {
        const { screen, world, live } = yield* withDock;
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        (element as unknown as HTMLElement).style.display = "none";
        yield* TestClock.adjust("10 seconds");
        const gone: Array<string> = [];
        (element as unknown as HTMLElement).style.display = "";
        yield* settled(() => {
          gone.push(
            ...imgs(element).flatMap((each) => {
              const src = each.getAttribute("src") ?? "";
              return live.has(src) ? [] : [src];
            }),
          );
          return imgs(element).length === 1;
        });
        expect(gone).toStrictEqual([]);
      }),
  );

  it.effect("revokes the URL of a picture whose check a newer version interrupts", () =>
    Effect.gen(function* () {
      const { screen, world, live } = yield* withDock;
      const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
      yield* settled(() => frames(element).length === 1);
      screen.near(frames(element)[0] as Element, true);
      yield* settled(() => imgs(element).length === 1);
      const first = imgs(element)[0]?.getAttribute("src");
      yield* world.file(dock, cutPng);
      yield* world.state(dock, picture(dock, cutPng.length, "v2"));
      yield* settled(() => world.reads.length === 2);
      yield* quiet;
      expect(live.size).toBe(2);
      yield* world.file(dock, other);
      yield* world.state(dock, picture(dock, other.length, "v3"));
      yield* settled(() => imgs(element)[0]?.getAttribute("src") !== first);
      yield* TestClock.adjust("5 seconds");
      expect([...live.keys()]).toStrictEqual([imgs(element)[0]?.getAttribute("src")]);
    }),
  );

  it.effect(
    "gives a picture with empty alt text an empty alt attribute, and the file's name when it is not drawn",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        yield* world.state("/w/none.png", { _tag: "Missing" });
        const { element } = yield* showPictures(
          [
            { path: dock, alt: "" },
            { path: "/w/none.png", alt: "" },
          ],
          world,
        );
        yield* settled(() => frames(element).length === 2);
        for (const frame of frames(element)) screen.near(frame, true);
        yield* settled(() => imgs(element).length === 1);
        expect(imgs(element)[0]?.getAttribute("alt")).toBe("");
        yield* settled(() => frames(element)[1]?.textContent === "none.png (file not found)");
      }),
  );

  it.effect(
    "reads a picture under the absolute path its description names, not the path as written",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        yield* world.file("/home/u/pics/a.png", png);
        yield* world.state("~/pics/a.png", picture("/home/u/pics/a.png", png.length));
        const { element } = yield* showPictures([{ path: "~/pics/a.png", alt: "A" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        expect(world.reads).toStrictEqual([{ path: "/home/u/pics/a.png", length: readLimit }]);
      }),
  );

  it.effect("keeps the picture a cut file shows 3 seconds, as the file view does", () =>
    Effect.gen(function* () {
      const { screen, world } = yield* withDock;
      const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
      yield* settled(() => frames(element).length === 1);
      screen.near(frames(element)[0] as Element, true);
      yield* settled(() => imgs(element).length === 1);
      const before = imgs(element)[0]?.getAttribute("src");
      yield* world.file(dock, cutPng);
      yield* world.state(dock, picture(dock, cutPng.length, "v2"));
      yield* TestClock.adjust("2 seconds");
      yield* quiet;
      expect(imgs(element)[0]?.getAttribute("src")).toBe(before);
      yield* world.file(dock, other);
      yield* world.state(dock, picture(dock, other.length, "v3"));
      yield* settled(() => imgs(element)[0]?.getAttribute("src") !== before);
      expect(element.textContent).not.toContain("contains errors");
    }),
  );

  it.effect(
    "draws a picture at the size of its bytes, whichever version the description is of",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        yield* world.file(dock, pngOf(120, 60));
        yield* world.state(dock, picture(dock, 70, "v2", { width: 60, height: 120 }));
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element)[0]?.querySelector("[aria-busy]") != null);
        expect(frames(element)[0]?.querySelector("[aria-busy]")?.getAttribute("style")).toContain(
          "60px",
        );
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        const style = frames(element)[0]?.querySelector("[aria-busy]")?.getAttribute("style");
        expect(style).toContain("120px");
        expect(style).toContain("120 / 60");
      }),
  );

  it.effect(
    "draws a picture again when its file is restored to the bytes that were on screen",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        yield* world.file(dock, cutPng);
        yield* world.state(dock, picture(dock, cutPng.length, "v2"));
        yield* TestClock.adjust("4 seconds");
        yield* settled(() => element.textContent?.includes("contains errors") === true);
        yield* world.file(dock, png);
        yield* world.state(dock, picture(dock, png.length, "v3"));
        yield* settled(() => imgs(element).length === 1);
        expect(element.textContent).not.toContain("contains errors");
      }),
  );

  it.effect(
    "draws the fresh bytes of a repaired picture at once, without waiting for the damaged copy this device kept",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        yield* world.file(dock, cutPng);
        yield* world.state(dock, picture(dock, cutPng.length, "v2"));
        yield* TestClock.adjust("4 seconds");
        yield* settled(() => element.textContent?.includes("contains errors") === true);
        yield* TestClock.adjust("1 second");
        yield* world.file(dock, png);
        yield* world.state(dock, picture(dock, png.length, "v3"));
        for (let step = 0; step < 100; step += 1)
          yield* Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis"));
        expect(imgs(element).length).toBe(1);
        expect(element.textContent).not.toContain("contains errors");
      }),
  );

  it.effect(
    "keeps the picture on screen in every frame after an edit gives it another key, and ends as a box when the view is far",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        const { element, change } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        const reads = world.reads.length;
        change([
          { path: "/w/none.png", alt: "None" },
          { path: dock, alt: "Dock" },
        ]);
        const sampled: number[] = [];
        const dockDrawn = () =>
          imgs(element).filter((img) => img.getAttribute("alt") === "Dock").length;
        for (let step = 0; step < 30; step += 1) {
          yield* Effect.yieldNow;
          sampled.push(dockDrawn());
        }
        for (let step = 0; step < 80; step += 1) {
          yield* Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis"));
          sampled.push(dockDrawn());
        }
        expect(sampled.filter((count) => count !== 1)).toStrictEqual([]);
        expect(world.reads.length).toBe(reads);
        screen.near(frames(element)[1] as Element, false);
        yield* settled(() => imgs(element).every((img) => img.getAttribute("alt") !== "Dock"));
      }),
  );

  it.effect("draws a picture again when a read that failed is followed by the same bytes", () =>
    Effect.gen(function* () {
      const { screen, world } = yield* withDock;
      const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
      yield* settled(() => frames(element).length === 1);
      screen.near(frames(element)[0] as Element, true);
      yield* settled(() => imgs(element).length === 1);
      world.hold(true);
      yield* world.state(dock, picture(dock, png.length, "v2"));
      yield* settled(() => world.held.length === 1);
      yield* (world.held[0] as (typeof world.held)[number]).answer({
        _tag: "Failed",
        message: "permission denied",
      } as never);
      yield* settled(() => element.textContent?.includes("permission denied") === true);
      world.hold(false);
      yield* world.state(dock, picture(dock, png.length, "v3"));
      yield* settled(() => imgs(element).length === 1);
      expect(element.textContent).not.toContain("permission denied");
    }),
  );

  it.effect(
    "hands a picture to the view that replaces one that is gone, and revokes it when none comes",
    () =>
      Effect.gen(function* () {
        const { screen, world, revoked } = yield* withDock;
        const { element, change } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        const src = imgs(element)[0]?.getAttribute("src");
        yield* quiet;
        const reads = world.reads.length;
        change([]);
        yield* settled(() => frames(element).length === 0);
        yield* TestClock.adjust("100 millis");
        expect(revoked).toStrictEqual([]);
        change([{ path: dock, alt: "Dock" }]);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        yield* quiet;
        expect(imgs(element)[0]?.getAttribute("src")).toBe(src);
        expect(world.reads.length).toBe(reads);
        expect(revoked).toStrictEqual([]);
        change([]);
        yield* settled(() => frames(element).length === 0);
        yield* TestClock.adjust("7 seconds");
        expect(revoked).toStrictEqual([src]);
      }),
  );

  it.effect("stops following the file while its tab is hidden, and follows it when shown", () =>
    Effect.gen(function* () {
      const { screen, world } = yield* withDock;
      const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
      yield* settled(() => frames(element).length === 1);
      screen.near(frames(element)[0] as Element, true);
      yield* settled(() => imgs(element).length === 1 && world.open.watching === 2);
      (element as unknown as HTMLElement).style.display = "none";
      yield* settled(() => world.open.watching === 0);
      yield* TestClock.adjust("5 seconds");
      expect(imgs(element).length).toBe(0);
      (element as unknown as HTMLElement).style.display = "";
      yield* settled(() => imgs(element).length === 1);
    }),
  );

  it.effect(
    "draws a picture seen before from the copy this device kept while pico is away, and says a picture never seen is available when connected",
    () =>
      Effect.gen(function* () {
        const screen = yield* viewport;
        yield* browser;
        const kept = new Map();
        yield* Effect.scoped(
          Effect.gen(function* () {
            const online = yield* diskOver(kept);
            yield* online.file(dock, png);
            yield* online.state(dock, picture(dock, png.length, "v1"));
            const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], online);
            yield* settled(() => frames(element).length === 1);
            screen.near(frames(element)[0] as Element, true);
            yield* settled(() => imgs(element).length === 1);
            yield* TestClock.adjust("1 second");
          }),
        );
        const away = yield* diskOver(kept);
        away.away(true);
        const { element } = yield* showPictures(
          [
            { path: dock, alt: "Dock" },
            { path: "/w/never.png", alt: "Never" },
          ],
          away,
        );
        yield* settled(() => frames(element).length === 2);
        for (const frame of frames(element)) screen.near(frame, true);
        yield* TestClock.adjust("2 seconds");
        yield* settled(() => imgs(element).length === 1);
        yield* settled(
          () => frames(element)[1]?.textContent === "Never (available when connected to pico)",
        );
        expect(imgs(element)[0]?.getAttribute("alt")).toBe("Dock");
        expect(element.querySelectorAll('[role="alert"], [role="status"]').length).toBe(0);
      }),
  );
});
