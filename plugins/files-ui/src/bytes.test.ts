// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { type BytesShown, FileView, FileViewer, FilesUi, readLimit } from "@usepico/files-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import type { Element } from "happy-dom";
import { disk, found, keepsNothingOf, nth, quiet, settled, sha256Of, show } from "../test/page.ts";

const type = "acme/size-ui/size";

// A plugin as another author writes it: it draws the size and the first byte of what FileViewer.bytes gives.
const sizeUi = (options?: { readonly noun?: string }) => {
  const calls: Array<BytesShown> = [];
  const plugin = UiPlugin.define(UiPlugin.api("acme/size-ui", { features: [FileView(type)] }), {
    features: FileView(type).toLayer(
      FileViewer.bytes((h, shown) => {
        calls.push(shown);
        return h.p(`${shown.file.version}: ${shown.data.length} bytes from ${shown.data[0]}`);
      }, options),
    ),
    hooks: [FilesUi.offer(type, () => true, { order: -1 })],
  });
  return { plugin, calls };
};

const text = (element: Element) => element.textContent ?? "";

describe("FileViewer.bytes", () => {
  it.effect(
    "gives the view the bytes with the description they were read from, and keeps them until the next version is read",
    () =>
      Effect.gen(function* () {
        const { plugin, calls } = sizeUi();
        const world = yield* disk;
        yield* world.file("/w/a.bin", Uint8Array.of(7, 8, 9));
        yield* world.state("/w/a.bin", found("/w/a.bin", 3, 1, "v1"));
        const { element } = yield* show({ path: "/w/a.bin" }, world, [plugin]);
        yield* settled(() => text(element).includes("v1: 3 bytes from 7"));
        expect(world.reads).toStrictEqual([{ path: "/w/a.bin", length: readLimit }]);

        world.hold(true);
        yield* world.state("/w/a.bin", found("/w/a.bin", 4, 2, "v2"));
        yield* settled(() => world.held.length === 1);
        expect(world.held[0]?.input).toStrictEqual({
          path: "/w/a.bin",
          length: readLimit,
          known: { hash: sha256Of(Uint8Array.of(7, 8, 9)), length: 3 },
        });
        expect(text(element)).toContain("v2: 3 bytes from 7");
        yield* nth(world.held, 0).answer(Uint8Array.of(5, 6, 7, 8));
        yield* settled(() => text(element).includes("v2: 4 bytes from 5"));

        yield* world.state("/w/a.bin", found("/w/a.bin", 4, 3, "v3"));
        yield* settled(() => world.held.length === 2);
        yield* nth(world.held, 1).answer(Uint8Array.of(9, 9, 9, 9));
        yield* settled(() => text(element).includes("v3: 4 bytes from 9"));
        expect([...new Set(calls.map(({ file }) => file.version))]).toStrictEqual([
          "v1",
          "v2",
          "v3",
        ]);
        expect(calls.find(({ file }) => file.version === "v2")?.data.length).toBe(3);
      }),
  );

  it.effect(
    "calls the view with no bytes for an empty file, which pico is asked about as for any file",
    () =>
      Effect.gen(function* () {
        const { plugin } = sizeUi();
        const world = yield* disk;
        yield* world.state("/w/e.bin", found("/w/e.bin", 0, 1, "v1"));
        const { element } = yield* show({ path: "/w/e.bin" }, world, [plugin]);
        yield* settled(() => text(element).includes("v1: 0 bytes"));
        expect(world.reads).toStrictEqual([{ path: "/w/e.bin", length: readLimit }]);
      }),
  );

  it.effect(
    "says a file over 20 MiB is not shown with the noun it is given, and neither reads it nor calls the view",
    () =>
      Effect.gen(function* () {
        const plain = sizeUi();
        const named = sizeUi({ noun: "picture" });
        const world = yield* disk;
        yield* world.state("/w/huge.bin", found("/w/huge.bin", readLimit + 1));
        const first = yield* show({ path: "/w/huge.bin" }, world, [plain.plugin]);
        yield* settled(() => text(first.element).includes("so it is not shown"));
        expect(text(first.element)).toContain(
          "This file is 21 MB, more than 21 MB, so it is not shown.",
        );
        const second = yield* show({ path: "/w/huge.bin" }, world, [named.plugin]);
        yield* settled(() => text(second.element).includes("so it is not shown"));
        expect(text(second.element)).toContain(
          "This picture is 21 MB, more than 21 MB, so it is not shown.",
        );
        expect(world.reads).toStrictEqual([]);
        expect([...plain.calls, ...named.calls]).toStrictEqual([]);
      }),
  );

  it.effect(
    "says pico is away over the last bytes of the same path, and reads again when it is back",
    () =>
      Effect.gen(function* () {
        const { plugin } = sizeUi();
        const world = yield* disk;
        yield* world.file("/w/a.bin", Uint8Array.of(7, 8, 9));
        yield* world.state("/w/a.bin", found("/w/a.bin", 3, 1, "v1"));
        const { element } = yield* show({ path: "/w/a.bin" }, world, [plugin]);
        yield* settled(() => text(element).includes("v1: 3 bytes from 7"));

        world.away(true);
        yield* world.file("/w/a.bin", Uint8Array.of(1, 2));
        yield* world.state("/w/a.bin", found("/w/a.bin", 2, 2, "v2"));
        yield* settled(() =>
          text(element).includes(
            "pico is not connected. This is the copy kept on this device and may not be the latest.",
          ),
        );
        expect(text(element)).toContain("v2: 3 bytes from 7");

        world.away(false);
        yield* TestClock.adjust("1 second");
        yield* settled(() => text(element).includes("v2: 2 bytes from 1"));
        expect(text(element)).not.toContain("pico is not connected");
      }),
  );

  it.effect(
    "says a read failed with the noun and the reason, keeps the bytes of the same path and shows none of another path",
    () =>
      Effect.gen(function* () {
        const { plugin } = sizeUi({ noun: "picture" });
        const world = yield* disk;
        yield* world.file("/w/a.bin", Uint8Array.of(7, 8, 9));
        yield* world.state("/w/a.bin", found("/w/a.bin", 3, 1, "v1"));
        yield* world.state("/w/b.bin", found("/w/b.bin", 2, 1, "w1"));
        const { element, change } = yield* show({ path: "/w/a.bin" }, world, [plugin]);
        yield* settled(() => text(element).includes("v1: 3 bytes from 7"));

        world.hold(true);
        yield* world.state("/w/a.bin", found("/w/a.bin", 3, 2, "v2"));
        yield* settled(() => world.held.length === 1);
        yield* nth(world.held, 0).answer({ _tag: "Failed", message: "permission denied" });
        yield* settled(() =>
          text(element).includes(
            "This copy could not be checked: permission denied. It may not be the latest.",
          ),
        );
        expect(text(element)).toContain("v2: 3 bytes from 7");

        change({ path: "/w/b.bin" });
        yield* settled(() => world.held.length === 2);
        expect(text(element)).not.toContain("v1:");
        expect(text(element)).not.toContain("could not be");
        yield* nth(world.held, 1).answer(Uint8Array.of(4, 4));
        yield* settled(() => text(element).includes("w1: 2 bytes from 4"));
      }),
  );

  it.effect(
    "never shows the bytes of one path under another path's name, also when the other path's state is already known",
    () =>
      Effect.gen(function* () {
        const { plugin } = sizeUi();
        const world = yield* disk;
        yield* world.file("/w/a.bin", Uint8Array.of(7, 8, 9));
        yield* world.file("/w/b.bin", Uint8Array.of(4, 4));
        yield* world.state("/w/a.bin", found("/w/a.bin", 3, 1, "v1"));
        yield* world.state("/w/b.bin", found("/w/b.bin", 2, 1, "w1"));
        // A second page on b.bin keeps its state known, so the first page meets it with no Loading step.
        const { element, change } = yield* show(
          { path: "/w/a.bin", also: "/w/b.bin" },
          world,
          [plugin],
          keepsNothingOf("/w/b.bin", world.kept),
        );
        yield* settled(() => text(element).includes("v1: 3 bytes from 7"));

        world.hold(true);
        change({ path: "/w/b.bin" });
        yield* settled(() => world.held.length === 1);
        expect(text(element)).not.toContain("bytes from 7");
        yield* nth(world.held, 0).answer(Uint8Array.of(4, 4));
        yield* settled(() => text(element).includes("w1: 2 bytes from 4"));
      }),
  );

  it.effect("stops asking again while pico is away when its page closes", () =>
    Effect.gen(function* () {
      const { plugin } = sizeUi();
      const world = yield* disk;
      world.away(true);
      yield* world.state("/w/a.bin", found("/w/a.bin", 3, 1, "v1"));
      yield* Effect.scoped(
        Effect.gen(function* () {
          const { element } = yield* show({ path: "/w/a.bin" }, world, [plugin]);
          yield* settled(() => text(element).includes("Available when connected to pico"));
          yield* TestClock.adjust("3 seconds");
          yield* settled(() => world.attempts() >= 3);
        }),
      );
      const asked = world.attempts();
      yield* TestClock.adjust("5 seconds");
      yield* quiet;
      expect(world.attempts()).toBe(asked);
    }),
  );
  it.effect(
    "says why a first read failed with the noun, and that pico is away, while no bytes are on screen",
    () =>
      Effect.gen(function* () {
        const { plugin } = sizeUi({ noun: "picture" });
        const world = yield* disk;
        yield* world.state("/w/a.bin", found("/w/a.bin", 3, 1, "v1"));
        world.hold(true);
        const failing = yield* show({ path: "/w/a.bin" }, world, [plugin]);
        yield* settled(() => world.held.length === 1);
        yield* nth(world.held, 0).answer({ _tag: "Failed", message: "permission denied" });
        yield* settled(() =>
          text(failing.element).includes("The picture could not be read: permission denied"),
        );

        const away = yield* disk;
        away.away(true);
        yield* away.state("/w/b.bin", found("/w/b.bin", 3, 1, "v1"));
        const never = yield* show({ path: "/w/b.bin" }, away, [plugin]);
        yield* TestClock.adjust("1 second");
        yield* settled(() => text(never.element).includes("Available when connected to pico"));
        expect(text(never.element)).not.toContain("v1:");
      }),
  );
});
