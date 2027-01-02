// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { type BytesShown, FileView, FileViewer, FilesUi, textLimit } from "@usepico/files-ui/api";
import { Copies, UiPlugin } from "@usepico/ui/client";
import { memoryCopiesOver } from "@usepico/ui/testing";
import type { Element } from "happy-dom";
import {
  diskOver,
  found,
  keepsNothingOf,
  nth,
  quiet,
  settled,
  sha256Of,
  show,
} from "../test/page.ts";

const text = (element: Element) => element.textContent ?? "";
const body = (element: Element) => element.querySelectorAll("pre")[1]?.textContent;

const type = "acme/size-ui/size";

// A plugin as another author writes it, drawing what FileViewer.bytes gives.
const sizeUi = () => {
  const calls: Array<BytesShown> = [];
  const plugin = UiPlugin.define(UiPlugin.api("acme/size-ui", { features: [FileView(type)] }), {
    features: FileView(type).toLayer(
      FileViewer.bytes((h, shown) => {
        calls.push(shown);
        return h.p(`${shown.data.length} bytes from ${shown.data[0]}`);
      }),
    ),
    hooks: [FilesUi.offer(type, () => true, { order: -1 })],
  });
  return { plugin, calls };
};

const device = () => new Map<string, Map<string, import("@usepico/ui/testing").Kept>>();

describe("the copies a file page keeps on the device", () => {
  it.effect(
    "shows a file opened before at once, while pico has not answered, and asks with the hash of the copy",
    () =>
      Effect.gen(function* () {
        const kept = device();
        const first = yield* diskOver(kept);
        yield* first.file("/w/a.txt", "hello");
        yield* first.state("/w/a.txt", found("/w/a.txt", 5));
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { element } = yield* show({ path: "/w/a.txt" }, first);
            yield* settled(() => body(element) === "hello");
            yield* settled(() => kept.get("/w/a.txt")?.get("text") !== undefined);
          }),
        );
        expect(kept.get("/w/a.txt")?.get("text")?.meta).toBe(
          sha256Of(new TextEncoder().encode("hello")),
        );

        const second = yield* diskOver(kept);
        second.hold(true);
        const { element } = yield* show({ path: "/w/a.txt" }, second);
        yield* settled(() => second.held.length === 1 && body(element) === "hello");
        expect(body(element)).toBe("hello");
        expect(nth(second.held, 0).input).toStrictEqual({
          path: "/w/a.txt",
          length: 1024 * 1024,
          known: { hash: sha256Of(new TextEncoder().encode("hello")), length: 5 },
        });
      }),
  );

  it.effect(
    "shows a file from its kept description when pico has not described it, and keeps the content when the same bytes are confirmed",
    () =>
      Effect.gen(function* () {
        const kept = device();
        const first = yield* diskOver(kept);
        yield* first.file("/w/a.txt", "hello");
        yield* first.state("/w/a.txt", found("/w/a.txt", 5));
        yield* Effect.scoped(
          Effect.gen(function* () {
            const { element } = yield* show({ path: "/w/a.txt" }, first);
            yield* settled(() => kept.get("/w/a.txt")?.get("text") !== undefined);
            expect(body(element)).toBe("hello");
          }),
        );

        const second = yield* diskOver(kept);
        yield* second.file("/w/a.txt", "hello");
        const { element } = yield* show({ path: "/w/a.txt" }, second);
        yield* settled(() => body(element) === "hello");
        const shown = element.querySelectorAll("pre")[1];
        yield* second.state("/w/a.txt", found("/w/a.txt", 5, 2, "touched"));
        yield* settled(() => second.reads.length === 2);
        yield* quiet;
        expect(element.querySelectorAll("pre")[1]).toBe(shown);
        expect(text(element)).not.toContain("not connected");
      }),
  );

  it.effect("replaces a copy with the new content of the same size, at once and kept", () =>
    Effect.gen(function* () {
      const kept = device();
      const first = yield* diskOver(kept);
      yield* first.file("/w/a.txt", "aaaa");
      yield* first.state("/w/a.txt", found("/w/a.txt", 4));
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { element } = yield* show({ path: "/w/a.txt" }, first);
          yield* settled(() => kept.get("/w/a.txt")?.get("text") !== undefined);
          expect(body(element)).toBe("aaaa");
        }),
      );
      const second = yield* diskOver(kept);
      yield* second.file("/w/a.txt", "bbbb");
      yield* second.state("/w/a.txt", found("/w/a.txt", 4));
      second.hold(true);
      const { element } = yield* show({ path: "/w/a.txt" }, second);
      yield* settled(() => second.held.length === 1 && body(element) === "aaaa");
      expect(body(element)).toBe("aaaa");
      yield* nth(second.held, 0).answer(new TextEncoder().encode("bbbb"));
      yield* settled(() => body(element) === "bbbb");
      yield* settled(
        () =>
          kept.get("/w/a.txt")?.get("text")?.meta === sha256Of(new TextEncoder().encode("bbbb")),
      );
    }),
  );

  it.effect("says nothing in the first second, then that it is checking, until pico answers", () =>
    Effect.gen(function* () {
      const kept = device();
      const first = yield* diskOver(kept);
      yield* first.file("/w/a.txt", "hello");
      yield* first.state("/w/a.txt", found("/w/a.txt", 5));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* show({ path: "/w/a.txt" }, first);
          yield* settled(() => kept.get("/w/a.txt")?.get("text") !== undefined);
        }),
      );
      const second = yield* diskOver(kept);
      yield* second.file("/w/a.txt", "hello");
      yield* second.state("/w/a.txt", found("/w/a.txt", 5));
      second.hold(true);
      const opened = yield* Clock.currentTimeMillis;
      const { element } = yield* show({ path: "/w/a.txt" }, second);
      yield* settled(() => second.held.length === 1);
      yield* TestClock.adjust(Duration.millis(opened + 999 - (yield* Clock.currentTimeMillis)));
      yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);
      expect(
        [...element.querySelectorAll('[role="status"]')].map((each) => each.textContent),
      ).toStrictEqual([]);
      yield* TestClock.adjust("1 millis");
      yield* settled(() => text(element).includes("Checking for a newer version…"));
      expect(element.querySelectorAll('[role="status"]')).toHaveLength(1);
      yield* nth(second.held, 0).answer(new TextEncoder().encode("hello"));
      yield* settled(() => !text(element).includes("Checking"));
      expect(body(element)).toBe("hello");
    }),
  );

  it.effect(
    "says pico is not connected over the copy of a file that was viewed, and not over one that never was, and drops the line when pico is back",
    () =>
      Effect.gen(function* () {
        const kept = device();
        const first = yield* diskOver(kept);
        yield* first.file("/w/a.txt", "hello");
        yield* first.state("/w/a.txt", found("/w/a.txt", 5));
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* show({ path: "/w/a.txt" }, first);
            yield* settled(
              () =>
                kept.get("/w/a.txt")?.get("text") !== undefined &&
                kept.get("/w/a.txt")?.get("file") !== undefined,
            );
          }),
        );
        const away = yield* diskOver(kept);
        away.away(true);
        const seen = yield* show({ path: "/w/a.txt" }, away);
        yield* TestClock.adjust("1 second");
        yield* settled(() =>
          text(seen.element).includes(
            "pico is not connected. This is the copy kept on this device and may not be the latest.",
          ),
        );
        expect(body(seen.element)).toBe("hello");
        expect(text(seen.element)).not.toContain("Available when connected");

        const never = yield* show({ path: "/w/b.txt" }, away);
        yield* TestClock.adjust("1 second");
        yield* settled(() => text(never.element).includes("Available when connected to pico"));
        expect(text(never.element)).not.toContain("kept on this device");

        away.away(false);
        yield* away.file("/w/a.txt", "hello");
        yield* away.state("/w/a.txt", found("/w/a.txt", 5));
        yield* TestClock.adjust("1 second");
        yield* settled(() => !text(seen.element).includes("not connected"));
        expect(body(seen.element)).toBe("hello");
      }),
  );

  it.effect("says why a check failed, with the copy still shown", () =>
    Effect.gen(function* () {
      const kept = device();
      const first = yield* diskOver(kept);
      yield* first.file("/w/a.txt", "hello");
      yield* first.state("/w/a.txt", found("/w/a.txt", 5));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* show({ path: "/w/a.txt" }, first);
          yield* settled(() => kept.get("/w/a.txt")?.get("text") !== undefined);
        }),
      );
      const second = yield* diskOver(kept);
      yield* second.state("/w/a.txt", found("/w/a.txt", 5));
      second.hold(true);
      const { element } = yield* show({ path: "/w/a.txt" }, second);
      yield* settled(() => second.held.length === 1);
      yield* nth(second.held, 0).answer({ _tag: "Failed", message: "permission denied" });
      yield* settled(() =>
        text(element).includes(
          "This copy could not be checked: permission denied. It may not be the latest.",
        ),
      );
      expect(body(element)).toBe("hello");
    }),
  );

  it.effect("drops every copy of a file that is gone or that cannot be read", () =>
    Effect.gen(function* () {
      const kept = device();
      const world = yield* diskOver(kept);
      yield* world.file("/w/a.txt", "hello");
      yield* world.state("/w/a.txt", found("/w/a.txt", 5));
      const { element } = yield* show({ path: "/w/a.txt" }, world);
      yield* settled(() => kept.get("/w/a.txt")?.size === 2);
      yield* world.state("/w/a.txt", { _tag: "Missing" });
      yield* settled(() => text(element).includes("No file here"));
      expect(kept.has("/w/a.txt")).toBe(false);

      yield* world.state("/w/a.txt", found("/w/a.txt", 5, 3));
      yield* settled(() => kept.get("/w/a.txt")?.size === 2);
      yield* world.state("/w/a.txt", { _tag: "Unreadable", reason: "permission denied" });
      yield* settled(() => text(element).includes("Cannot open this path"));
      expect(kept.has("/w/a.txt")).toBe(false);
    }),
  );

  it.effect("treats a copy whose bytes do not match its hash as absent", () =>
    Effect.gen(function* () {
      const kept = device();
      kept.set(
        "/w/a.txt",
        new Map([
          [
            "text",
            {
              meta: sha256Of(new TextEncoder().encode("other")),
              data: new TextEncoder().encode("hello"),
              began: 1,
            },
          ],
        ]),
      );
      const world = yield* diskOver(kept);
      yield* world.file("/w/a.txt", "world");
      yield* world.state("/w/a.txt", found("/w/a.txt", 5));
      world.hold(true);
      const { element } = yield* show({ path: "/w/a.txt" }, world);
      yield* settled(() => world.held.length === 1);
      expect(body(element)).toBeUndefined();
      expect(nth(world.held, 0).input).toStrictEqual({ path: "/w/a.txt", length: 1024 * 1024 });
    }),
  );

  it.effect("keeps the text view's copy and the picture view's copy of one path apart", () =>
    Effect.gen(function* () {
      const kept = device();
      const { plugin } = sizeUi();
      const world = yield* diskOver(kept);
      yield* world.file("/w/a.txt", "hello");
      yield* world.state("/w/a.txt", found("/w/a.txt", 5));
      yield* show({ path: "/w/a.txt" }, world, [plugin]);
      yield* settled(() => kept.get("/w/a.txt")?.get("bytes") !== undefined);
      yield* show({ path: "/w/a.txt" }, world);
      yield* settled(() => kept.get("/w/a.txt")?.get("text") !== undefined);
      expect([...(kept.get("/w/a.txt")?.keys() ?? [])].toSorted()).toStrictEqual([
        "bytes",
        "file",
        "text",
      ]);
    }),
  );

  it.effect("never shows the text of one path under the name of another", () =>
    Effect.gen(function* () {
      const world = yield* diskOver(device());
      yield* world.file("/w/a.txt", "alpha");
      yield* world.file("/w/b.txt", "beta");
      yield* world.state("/w/a.txt", found("/w/a.txt", 5));
      yield* world.state("/w/b.txt", found("/w/b.txt", 4));
      const { element, change } = yield* show(
        { path: "/w/a.txt", also: "/w/b.txt" },
        world,
        [],
        keepsNothingOf("/w/b.txt", world.kept),
      );
      yield* settled(() => body(element) === "alpha");
      world.hold(true);
      change({ path: "/w/b.txt" });
      yield* settled(() => world.held.length === 1);
      expect(element.querySelector("h2")?.textContent).toBe("b.txt");
      expect(text(element)).not.toContain("alpha");
      yield* nth(world.held, 0).answer(new TextEncoder().encode("beta"));
      yield* settled(() => body(element) === "beta");
    }),
  );

  it.effect(
    "gives the view the current file with the same bytes and hash when pico confirms them after the file was touched",
    () =>
      Effect.gen(function* () {
        const sized = sizeUi();
        const world = yield* diskOver(device());
        yield* world.file("/w/a.txt", "hello");
        yield* world.state("/w/a.txt", found("/w/a.txt", 5, 1, "v1"));
        yield* show({ path: "/w/a.txt" }, world, [sized.plugin]);
        yield* settled(() => sized.calls.length === 1);
        yield* settled(() => world.kept.get("/w/a.txt")?.size === 2);
        yield* world.state("/w/a.txt", found("/w/a.txt", 5, 2, "v2"));
        yield* settled(() => world.reads.length === 2);
        yield* quiet;
        expect(world.reads[1]).toHaveProperty("known");
        expect(sized.calls.at(-1)?.file.version).toBe("v2");
        expect(new Set(sized.calls.map(({ hash }) => hash)).size).toBe(1);
      }),
  );

  it.effect("shows the kept description only until pico describes the file", () =>
    Effect.gen(function* () {
      const kept = device();
      const first = yield* diskOver(kept);
      yield* first.file("/w/a.txt", "old text");
      yield* first.state("/w/a.txt", found("/w/a.txt", 8, 1, "old"));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* show({ path: "/w/a.txt" }, first);
          yield* settled(() => kept.get("/w/a.txt")?.size === 2);
        }),
      );

      const second = yield* diskOver(kept);
      yield* second.file("/w/a.txt", "new");
      yield* second.state("/w/a.txt", found("/w/a.txt", 3, 2, "new"));
      const gate = yield* Deferred.make<void>();
      const slow = Layer.succeed(
        Copies,
        Copies.of({
          ...memoryCopiesOver(kept),
          // The description pico gives is not stored, so that the kept one is still the old one.
          put: (key, part, copy) =>
            part === "file" ? Effect.void : memoryCopiesOver(kept).put(key, part, copy),
          get: (key, part) =>
            part === "file"
              ? Effect.andThen(Deferred.await(gate), memoryCopiesOver(kept).get(key, part))
              : memoryCopiesOver(kept).get(key, part),
        }),
      );
      const { element } = yield* show({ path: "/w/a.txt" }, second, [], slow);
      yield* settled(() => body(element) === "new");
      yield* Deferred.succeed(gate, undefined);
      yield* quiet;
      expect(body(element)).toBe("new");
      expect(second.reads.every(({ length }) => length === textLimit)).toBe(true);
      expect(second.reads).toHaveLength(1);
    }),
  );
  const hashOfText = (value: string) => sha256Of(new TextEncoder().encode(value));
  const kept1 = (value: string, began = 1) => ({
    meta: hashOfText(value),
    data: new TextEncoder().encode(value),
    began,
  });

  it.effect(
    "asks about what is on screen and not about what the device holds, so a copy another page stored never confirms old content",
    () =>
      Effect.gen(function* () {
        const kept = device();
        const world = yield* diskOver(kept);
        yield* world.file("/w/a.txt", "version one");
        yield* world.state("/w/a.txt", found("/w/a.txt", 11, 1, "v1"));
        const { element } = yield* show({ path: "/w/a.txt" }, world);
        yield* settled(() => body(element) === "version one");
        yield* settled(() => kept.get("/w/a.txt")?.get("text") !== undefined);
        // Another page of the window stores the next version.
        kept.get("/w/a.txt")?.set("text", kept1("version two", 9));
        yield* world.file("/w/a.txt", "version two");
        yield* world.state("/w/a.txt", found("/w/a.txt", 11, 2, "v2"));
        yield* settled(() => body(element) === "version two");
        expect(world.reads.map((read) => read.known)).toStrictEqual([
          undefined,
          { hash: hashOfText("version one"), length: 11 },
        ]);
        expect(text(element)).not.toContain("Checking");
      }),
  );

  it.effect("shows a kept copy first only while nothing of the path is on screen, in order", () =>
    Effect.gen(function* () {
      const world = yield* diskOver(device());
      yield* world.file("/w/a.txt", "one");
      yield* world.state("/w/a.txt", found("/w/a.txt", 3, 1, "v1"));
      const { element } = yield* show({ path: "/w/a.txt" }, world);
      yield* settled(() => body(element) === "one");
      world.hold(true);
      yield* world.state("/w/a.txt", found("/w/a.txt", 3, 2, "v2"));
      yield* settled(() => world.held.length === 1);
      yield* world.state("/w/a.txt", found("/w/a.txt", 3, 3, "v3"));
      yield* settled(() => world.held.length === 2);
      yield* nth(world.held, 1).answer(new TextEncoder().encode("one"));
      yield* settled(() => text(element).length > 0);
      yield* quiet;
      expect(body(element)).toBe("one");
      expect(text(element)).not.toContain("Checking");
    }),
  );

  it.effect("shows content and pages while the copies are being written and deleted", () =>
    Effect.gen(function* () {
      const kept = device();
      const world = yield* diskOver(kept);
      yield* world.file("/w/a.txt", "hello");
      yield* world.state("/w/a.txt", found("/w/a.txt", 5));
      yield* world.state("/w/gone.txt", { _tag: "Missing" });
      const open = memoryCopiesOver(kept);
      const stuck = Layer.succeed(
        Copies,
        Copies.of({ ...open, put: () => Effect.never, delete: () => Effect.never }),
      );
      const shown = yield* show({ path: "/w/a.txt" }, world, [], stuck);
      yield* settled(() => body(shown.element) === "hello");
      const missing = yield* show({ path: "/w/gone.txt" }, world, [], stuck);
      yield* settled(() => text(missing.element).includes("No file here"));
    }),
  );

  it.effect(
    "keeps the copy under the absolute path the description names, and removes it with the one under the path as given",
    () =>
      Effect.gen(function* () {
        const kept = device();
        const world = yield* diskOver(kept);
        yield* world.file("/home/me/notes.md", "hello");
        yield* world.state("~/notes.md", found("/home/me/notes.md", 5));
        yield* show({ path: "~/notes.md" }, world);
        yield* settled(() => kept.get("/home/me/notes.md")?.get("text") !== undefined);
        yield* settled(() => kept.get("~/notes.md")?.get("file") !== undefined);
        yield* world.state("~/notes.md", { _tag: "Missing" });
        yield* settled(() => kept.size === 0);
      }),
  );

  it.effect("asks for the most the view shows, not the size a kept description names", () =>
    Effect.gen(function* () {
      const kept = device();
      const first = yield* diskOver(kept);
      yield* first.file("/w/a.txt", "short");
      yield* first.state("/w/a.txt", found("/w/a.txt", 5));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* show({ path: "/w/a.txt" }, first);
          yield* settled(() => kept.get("/w/a.txt")?.size === 2);
        }),
      );
      const world = yield* diskOver(kept);
      yield* world.file("/w/a.txt", "x".repeat(100));
      world.hold(true);
      const { element } = yield* show({ path: "/w/a.txt" }, world);
      yield* settled(() => world.held.length === 1 && body(element) === "short");
      expect(body(element)).toBe("short");
      expect(nth(world.held, 0).input.length).toBe(textLimit);
      yield* nth(world.held, 0).answer(new TextEncoder().encode("x".repeat(100)));
      yield* settled(() => body(element) === "x".repeat(100));
      expect(text(element)).not.toContain("Showing the first");
    }),
  );

  it.effect(
    "says pico is not connected over a kept empty file, and asks about it when it opens",
    () =>
      Effect.gen(function* () {
        const kept = device();
        const first = yield* diskOver(kept);
        yield* first.file("/w/empty.txt", "");
        yield* first.state("/w/empty.txt", found("/w/empty.txt", 0));
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* show({ path: "/w/empty.txt" }, first);
            yield* settled(() => first.reads.length === 1);
            yield* settled(() => kept.get("/w/empty.txt")?.get("text") !== undefined);
          }),
        );
        const away = yield* diskOver(kept);
        away.away(true);
        const { element } = yield* show({ path: "/w/empty.txt" }, away);
        yield* TestClock.adjust("1 second");
        yield* settled(() => text(element).includes("pico is not connected"));
        away.away(false);
        yield* away.file("/w/empty.txt", "");
        yield* away.state("/w/empty.txt", found("/w/empty.txt", 0));
        yield* TestClock.adjust("2 seconds");
        yield* settled(() => !text(element).includes("pico is not connected"));
        expect(away.reads.map((read) => read.known)).toStrictEqual([
          { hash: sha256Of(new Uint8Array()), length: 0 },
        ]);
      }),
  );

  it.effect(
    "says pico is not connected when it stops while the page is open, and is confirmed again when it is back",
    () =>
      Effect.gen(function* () {
        const kept = device();
        const world = yield* diskOver(kept);
        yield* world.file("/w/a.txt", "hello");
        yield* world.state("/w/a.txt", found("/w/a.txt", 5));
        const { element } = yield* show({ path: "/w/a.txt" }, world);
        yield* settled(() => body(element) === "hello");
        yield* TestClock.adjust("2 seconds");
        expect(text(element)).not.toContain("not connected");
        world.away(true);
        yield* TestClock.adjust("2 seconds");
        yield* settled(() => text(element).includes("pico is not connected"));
        expect(body(element)).toBe("hello");
        world.away(false);
        yield* TestClock.adjust("2 seconds");
        yield* settled(() => !text(element).includes("not connected"));
        expect(body(element)).toBe("hello");
        expect(world.reads.at(-1)?.known).toStrictEqual({ hash: hashOfText("hello"), length: 5 });
      }),
  );

  it.effect("keeps the copy of a read whose view closes the moment the bytes arrive", () =>
    Effect.gen(function* () {
      const kept = device();
      const world = yield* diskOver(kept);
      yield* world.file("/w/a.txt", "hello");
      yield* world.state("/w/a.txt", found("/w/a.txt", 5));
      world.hold(true);
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* show({ path: "/w/a.txt" }, world);
          yield* settled(() => world.held.length === 1);
          yield* nth(world.held, 0).answer(new TextEncoder().encode("hello"));
        }),
      );
      yield* settled(() => kept.get("/w/a.txt")?.get("text")?.meta === hashOfText("hello"));
    }),
  );
  it.effect("writes the copy of new bytes after the view showed them, not before", () =>
    Effect.gen(function* () {
      const kept = device();
      const world = yield* diskOver(kept);
      yield* world.file("/w/a.txt", "hello");
      yield* world.state("/w/a.txt", found("/w/a.txt", 5));
      world.hold(true);
      const { element } = yield* show({ path: "/w/a.txt" }, world);
      yield* settled(() => world.held.length === 1);
      yield* nth(world.held, 0).answer(new TextEncoder().encode("hello"));
      yield* settled(() => body(element) === "hello");
      expect(kept.get("/w/a.txt")?.get("text")).toBeUndefined();
      yield* TestClock.adjust("300 millis");
      yield* settled(() => kept.get("/w/a.txt")?.get("text")?.meta === hashOfText("hello"));
    }),
  );
});
