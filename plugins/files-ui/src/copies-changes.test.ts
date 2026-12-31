// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { textLimit } from "@usepico/files-ui/api";
import { Copies } from "@usepico/ui/client";
import { memoryCopiesOver } from "@usepico/ui/testing";
import type { Element } from "happy-dom";
import { diskOver, found, nth, settled, sha256Of, show } from "../test/page.ts";

const text = (element: Element) => element.textContent ?? "";
const body = (element: Element) => element.querySelectorAll("pre")[1]?.textContent;

const device = () => new Map<string, Map<string, import("@usepico/ui/testing").Kept>>();

describe("what a file page says and keeps as its file changes", () => {
  it.effect("keeps what is put for a file that is deleted and written again at once", () =>
    Effect.gen(function* () {
      const kept = device();
      const world = yield* diskOver(kept);
      const backing = memoryCopiesOver(kept);
      const gate = yield* Deferred.make<void>();
      let blocking = false;
      let waiting = false;
      const copies = Layer.succeed(
        Copies,
        Copies.of({
          ...backing,
          get: (key, part) =>
            Effect.gen(function* () {
              if (blocking && part === "file") {
                waiting = true;
                yield* Deferred.await(gate);
              }
              return yield* backing.get(key, part);
            }),
        }),
      );
      yield* world.file("/w/a.txt", "old");
      yield* world.state("/w/a.txt", found("/w/a.txt", 3, 1, "v1"));
      const { element } = yield* show({ path: "/w/a.txt" }, world, [], copies);
      yield* settled(() => kept.get("/w/a.txt")?.size === 2);
      blocking = true;
      yield* world.state("/w/a.txt", { _tag: "Missing" });
      yield* settled(() => waiting && text(element).includes("No file here"));
      yield* world.file("/w/a.txt", "new");
      yield* world.state("/w/a.txt", found("/w/a.txt", 3, 2, "v2"));
      yield* settled(
        () =>
          kept.get("/w/a.txt")?.get("text")?.meta === sha256Of(new TextEncoder().encode("new")) &&
          kept.get("/w/a.txt")?.get("file") !== undefined,
      );
      blocking = false;
      yield* Deferred.succeed(gate, undefined);
      yield* Effect.forEach(Array.from({ length: 50 }), () => Effect.yieldNow);
      expect([...(kept.get("/w/a.txt")?.keys() ?? [])].toSorted()).toStrictEqual(["file", "text"]);
    }),
  );

  it.effect("clears a failed check when the next one starts", () =>
    Effect.gen(function* () {
      const kept = device();
      const first = yield* diskOver(kept);
      yield* first.file("/w/a.txt", "old");
      yield* first.state("/w/a.txt", found("/w/a.txt", 3, 1, "v1"));
      yield* Effect.scoped(
        Effect.gen(function* () {
          yield* show({ path: "/w/a.txt" }, first);
          yield* settled(() => kept.get("/w/a.txt")?.get("text") !== undefined);
        }),
      );
      const world = yield* diskOver(kept);
      yield* world.state("/w/a.txt", found("/w/a.txt", 3, 1, "v1"));
      world.hold(true);
      const { element } = yield* show({ path: "/w/a.txt" }, world);
      yield* settled(() => world.held.length === 1);
      yield* nth(world.held, 0).answer({ _tag: "Failed", message: "permission denied" });
      yield* settled(() => text(element).includes("permission denied"));
      yield* world.state("/w/a.txt", found("/w/a.txt", 3, 2, "v2"));
      yield* settled(() => world.held.length === 2);
      yield* TestClock.adjust("1 second");
      yield* settled(() => text(element).includes("Checking for a newer version…"));
      expect(text(element)).not.toContain("permission denied");
    }),
  );

  it.effect("shows an incomplete character at the end of a file of exactly 1 MiB", () =>
    Effect.gen(function* () {
      const world = yield* diskOver(device());
      const bytes = new Uint8Array(textLimit).fill(0x41);
      bytes[textLimit - 1] = 0xc2;
      yield* world.file("/w/big.txt", bytes);
      yield* world.state("/w/big.txt", found("/w/big.txt", textLimit));
      const { element } = yield* show({ path: "/w/big.txt" }, world);
      yield* settled(() => (body(element)?.length ?? 0) > 0);
      expect(body(element)?.endsWith("\uFFFD")).toBe(true);
      expect(text(element)).not.toContain("Showing the first");
    }),
  );

  it.effect("keeps the description under the absolute path too, for a path opened as ~/x", () =>
    Effect.gen(function* () {
      const kept = device();
      const world = yield* diskOver(kept);
      yield* world.file("/home/me/a.txt", "hello");
      yield* world.state("~/a.txt", found("/home/me/a.txt", 5));
      const { element } = yield* show({ path: "~/a.txt" }, world);
      yield* settled(() => body(element) === "hello");
      yield* settled(() => kept.get("/home/me/a.txt")?.has("file") === true);
      expect(kept.get("~/a.txt")?.has("file")).toBe(true);
    }),
  );

  it.effect(
    "says a file is cut when it grows past 1 MiB from exactly 1 MiB with the same start",
    () =>
      Effect.gen(function* () {
        const world = yield* diskOver(device());
        const first = new Uint8Array(textLimit).fill(0x41);
        yield* world.file("/w/big.txt", first);
        yield* world.state("/w/big.txt", found("/w/big.txt", textLimit, 1, "v1"));
        const { element } = yield* show({ path: "/w/big.txt" }, world);
        yield* settled(() => (body(element)?.length ?? 0) === textLimit);
        expect(text(element)).not.toContain("Showing the first");
        const grown = new Uint8Array(textLimit + 1).fill(0x41);
        yield* world.file("/w/big.txt", grown);
        yield* world.state("/w/big.txt", found("/w/big.txt", textLimit + 1, 2, "v2"));
        yield* settled(() => text(element).includes("Showing the first"));
      }),
  );

  it.effect(
    "asks pico whether it is there only while its tab is shown, and at once when it shows",
    () =>
      Effect.gen(function* () {
        const world = yield* diskOver(device());
        yield* world.file("/w/a.txt", "a");
        yield* world.state("/w/a.txt", found("/w/a.txt", 1));
        const { element } = yield* show({ path: "/w/a.txt" }, world);
        yield* settled(() => body(element) === "a");
        yield* TestClock.adjust("2 seconds");
        yield* settled(() => world.probes() > 0);
        element.style.display = "none";
        yield* TestClock.adjust("1 second");
        yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);
        const hidden = world.probes();
        yield* TestClock.adjust("10 seconds");
        yield* Effect.forEach(Array.from({ length: 20 }), () => Effect.yieldNow);
        expect(world.probes()).toBe(hidden);
        world.away(true);
        element.style.display = "";
        yield* settled(() => text(element).includes("pico is not connected"));
      }),
  );
});
