// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import type { Element } from "happy-dom";
import { browser, viewport } from "../test/pictures.ts";
import { diskOver, keepsNothingOf, quiet, settled, sha256Of, showPictures } from "../test/page.ts";
import {
  cutPng,
  dock,
  frames,
  imgs,
  other,
  png,
  picture,
  withDock,
} from "../test/picture-world.ts";

describe("a picture in a text whose file changes", () => {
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
    "asks for what follows the bytes it drew when a picture grows, and draws the file's bytes",
    () =>
      Effect.gen(function* () {
        const { screen, live, world } = yield* withDock;
        const { element } = yield* showPictures(
          [{ path: dock, alt: "Dock" }],
          world,
          keepsNothingOf(dock, world.kept),
        );
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        const before = imgs(element)[0]?.getAttribute("src");
        const grown = Uint8Array.from([...png, 1, 2, 3]);
        yield* world.file(dock, grown);
        yield* world.state(dock, picture(dock, grown.length, "v2"));
        yield* settled(() => imgs(element)[0]?.getAttribute("src") !== before);
        expect(world.reads.map(({ known }) => known)).toStrictEqual([
          undefined,
          { hash: sha256Of(png), length: png.length },
        ]);
        const drawn = live.get(imgs(element)[0]?.getAttribute("src") ?? "");
        expect(
          new Uint8Array(
            yield* Effect.promise(async () => (await drawn?.arrayBuffer()) ?? new ArrayBuffer(0)),
          ),
        ).toStrictEqual(grown);
      }),
  );

  it.effect(
    "keeps the picture on screen for 3 seconds while its file is empty, and says it is no picture after that",
    () =>
      Effect.gen(function* () {
        const { screen, world } = yield* withDock;
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        const before = imgs(element)[0]?.getAttribute("src");
        yield* world.state(dock, picture(dock, 0, "v2", undefined, "text"));
        yield* TestClock.adjust("2 seconds");
        yield* quiet;
        expect(imgs(element)[0]?.getAttribute("src")).toBe(before);
        expect(element.textContent).not.toContain("not an image");
        yield* world.state(dock, picture(dock, png.length, "v3"));
        yield* TestClock.adjust("2 seconds");
        yield* quiet;
        expect(element.textContent).not.toContain("not an image");
        yield* world.state(dock, picture(dock, 0, "v4", undefined, "text"));
        yield* TestClock.adjust("4 seconds");
        yield* settled(() => element.textContent?.includes("not an image") === true);
        expect(imgs(element).length).toBe(0);
      }),
  );

  it.effect("revokes the picture a cut version replaced once the file is reported as broken", () =>
    Effect.gen(function* () {
      const { screen, live, world } = yield* withDock;
      const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
      yield* settled(() => frames(element).length === 1);
      screen.near(frames(element)[0] as Element, true);
      yield* settled(() => imgs(element).length === 1);
      yield* world.file(dock, cutPng);
      yield* world.state(dock, picture(dock, cutPng.length, "v2"));
      yield* TestClock.adjust("4 seconds");
      yield* settled(() => element.textContent?.includes("contains errors") === true);
      expect([...live.keys()]).toStrictEqual([]);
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
    "does not call a picture broken for a damaged copy kept on this device, which pico has not answered yet",
    () =>
      Effect.gen(function* () {
        const screen = yield* viewport;
        yield* browser;
        const kept = new Map();
        const first = yield* diskOver(kept);
        yield* first.file(dock, cutPng);
        yield* first.state(dock, picture(dock, cutPng.length, "v1"));
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], first);
            yield* settled(() => frames(element).length === 1);
            screen.near(frames(element)[0] as Element, true);
            yield* settled(() => element.textContent?.includes("contains errors") === true);
            yield* settled(() => kept.get(dock)?.has("bytes") === true);
          }),
        );
        const world = yield* diskOver(kept);
        yield* world.state(dock, picture(dock, cutPng.length, "v1"));
        world.hold(true);
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => world.held.length === 1);
        yield* TestClock.adjust("4 seconds");
        yield* quiet;
        expect(element.textContent).not.toContain("contains errors");
        expect(imgs(element).length).toBe(0);
      }),
  );
  it.effect(
    "revokes the picture of a file that is no picture, or gone, once the 3 seconds it keeps it have passed",
    () =>
      Effect.gen(function* () {
        const { screen, live, world } = yield* withDock;
        const { element } = yield* showPictures([{ path: dock, alt: "Dock" }], world);
        yield* settled(() => frames(element).length === 1);
        screen.near(frames(element)[0] as Element, true);
        yield* settled(() => imgs(element).length === 1);
        yield* world.state(dock, picture(dock, 0, "v2", undefined, "text"));
        yield* TestClock.adjust("2 seconds");
        yield* quiet;
        expect(live.size).toBe(1);
        yield* TestClock.adjust("2 seconds");
        yield* settled(() => live.size === 0);
        yield* world.state(dock, picture(dock, png.length, "v3"));
        yield* settled(() => imgs(element).length === 1);
        yield* world.state(dock, { _tag: "Missing" } as never);
        yield* TestClock.adjust("4 seconds");
        yield* settled(() => live.size === 0);
      }),
  );
});
