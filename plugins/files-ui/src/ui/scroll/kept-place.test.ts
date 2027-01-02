// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { OwnPlace } from "@usepico/files-ui/api";
import { TabPlace } from "@usepico/ui/client";
import { disk, dom, found, settled, show } from "../../../test/page.ts";

// A browser lays the text out after it has put the place, and then shows it 1 px above the value that was set.
// happy-dom has no layout, so the body gets one: 500 px high, 5000 px of content, and the snap on the setter.
const lay = (body: HTMLElement) => {
  let top = 0;
  let height = 5000;
  let late = false;
  Object.defineProperties(body, {
    clientHeight: { value: 500, configurable: true },
    scrollHeight: { get: () => height, configurable: true },
    scrollTop: {
      get: () => top,
      set: (value: number) => {
        top = value >= 800 && !late ? value - 1 : value;
      },
      configurable: true,
    },
  });
  return {
    scrollTo: (to: number) => {
      top = to;
      body.dispatchEvent(new dom.Event("scroll") as never);
    },
    detached: () => {
      top = 0;
    },
    // The browser shows the place 1 px above the value only after it has laid the text out.
    snapLater: () => {
      late = true;
    },
    quietlyShorten: (to: number) => {
      height = to;
      top = Math.min(top, to - 500);
    },
    snapped: () => body.dispatchEvent(new dom.Event("scroll") as never),
    top: () => top,
    grow: (to: number) => {
      height = to;
    },
    shorten: (to: number) => {
      height = to;
      top = Math.min(top, to - 500);
      body.dispatchEvent(new dom.Event("scroll") as never);
    },
  };
};

const topOf = (kept: Schema.Json | null) =>
  Object.values((kept as { views: Record<string, { top: number }> }).views)[0]?.top;

describe("Holding", () => {
  it.effect(
    "keeps the place that the reader scrolled to, and not the 1 px by which the browser shows a restored place",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.file("/w/a.txt", "one\ntwo\n");
        yield* world.state("/w/a.txt", found("/w/a.txt", 8));
        let kept: Schema.Json | null = null;
        const { element } = yield* show(
          { path: "/w/a.txt" },
          world,
          [],
          undefined,
          null,
          undefined,
          {
            last: Effect.sync(() => kept),
            keep: (place) =>
              Effect.sync(() => {
                kept = place;
              }),
          },
        );
        yield* settled(() => element.querySelector("[role=region]") !== null);
        const body = element.querySelector("[role=region]") as unknown as HTMLElement;
        const layout = lay(body);
        layout.scrollTo(900);
        expect(topOf(kept)).toBe(900);
        layout.detached();
        body.dispatchEvent(new dom.Event("animationstart", { bubbles: true }) as never);
        expect(layout.top()).toBe(899);
        layout.snapped();
        expect(topOf(kept)).toBe(900);
      }),
  );

  it.effect("does not take the end of content that got shorter for the place of its reader", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.file("/w/a.txt", "one\ntwo\n");
      yield* world.state("/w/a.txt", found("/w/a.txt", 8));
      let kept: Schema.Json | null = null;
      const { element } = yield* show({ path: "/w/a.txt" }, world, [], undefined, null, undefined, {
        last: Effect.sync(() => kept),
        keep: (place) =>
          Effect.sync(() => {
            kept = place;
          }),
      });
      yield* settled(() => element.querySelector("[role=region]") !== null);
      const body = element.querySelector("[role=region]") as unknown as HTMLElement;
      const layout = lay(body);
      layout.scrollTo(900);
      body.dispatchEvent(new dom.Event("touchstart", { bubbles: true }) as never);
      layout.shorten(1000);
      expect(layout.top()).toBe(500);
      yield* TestClock.adjust("200 millis");
      expect(topOf(kept)).toBe(900);
    }),
  );
  it.effect(
    "keeps where the reader scrolls to in content that grew to end there, after a touch",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.file("/w/a.txt", "one\ntwo\n");
        yield* world.state("/w/a.txt", found("/w/a.txt", 8));
        let kept: Schema.Json | null = null;
        const { element } = yield* show(
          { path: "/w/a.txt" },
          world,
          [],
          undefined,
          null,
          undefined,
          {
            last: Effect.sync(() => kept),
            keep: (place) =>
              Effect.sync(() => {
                kept = place;
              }),
          },
        );
        yield* settled(() => element.querySelector("[role=region]") !== null);
        const body = element.querySelector("[role=region]") as unknown as HTMLElement;
        const layout = lay(body);
        layout.scrollTo(900);
        layout.shorten(600);
        layout.detached();
        body.dispatchEvent(new dom.Event("touchstart", { bubbles: true }) as never);
        layout.grow(1000);
        expect(topOf(kept)).toBe(900);
        layout.scrollTo(500);
        expect(topOf(kept)).toBe(500);
      }),
  );
  it.effect(
    "keeps the stored place when a touch comes after a shrink and before its scroll event",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.file("/w/a.txt", "one\ntwo\n");
        yield* world.state("/w/a.txt", found("/w/a.txt", 8));
        let kept: Schema.Json | null = null;
        const { element } = yield* show(
          { path: "/w/a.txt" },
          world,
          [],
          undefined,
          null,
          undefined,
          {
            last: Effect.sync(() => kept),
            keep: (place) =>
              Effect.sync(() => {
                kept = place;
              }),
          },
        );
        yield* settled(() => element.querySelector("[role=region]") !== null);
        const body = element.querySelector("[role=region]") as unknown as HTMLElement;
        const layout = lay(body);
        layout.scrollTo(900);
        layout.quietlyShorten(1000);
        body.dispatchEvent(new dom.Event("touchstart", { bubbles: true }) as never);
        layout.snapped();
        yield* TestClock.adjust("200 millis");
        expect(topOf(kept)).toBe(900);
      }),
  );
  it.effect(
    "keeps the restored place when the browser shows it 1 px higher soon after a scroll",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.file("/w/a.txt", "one\ntwo\n");
        yield* world.state("/w/a.txt", found("/w/a.txt", 8));
        let kept: Schema.Json | null = null;
        const { element } = yield* show(
          { path: "/w/a.txt" },
          world,
          [],
          undefined,
          null,
          undefined,
          {
            last: Effect.sync(() => kept),
            keep: (place) =>
              Effect.sync(() => {
                kept = place;
              }),
          },
        );
        yield* settled(() => element.querySelector("[role=region]") !== null);
        const body = element.querySelector("[role=region]") as unknown as HTMLElement;
        const layout = lay(body);
        layout.snapLater();
        layout.scrollTo(900);
        layout.detached();
        body.dispatchEvent(new dom.Event("animationstart", { bubbles: true }) as never);
        expect(layout.top()).toBe(900);
        layout.scrollTo(899);
        yield* TestClock.adjust("200 millis");
        expect(topOf(kept)).toBe(900);
      }),
  );
  it.effect(
    "keeps the pixel at which a momentum scroll stops, which it reports one pixel at a time",
    () =>
      Effect.gen(function* () {
        const world = yield* disk;
        yield* world.file("/w/a.txt", "one\ntwo\n");
        yield* world.state("/w/a.txt", found("/w/a.txt", 8));
        let kept: Schema.Json | null = null;
        const { element } = yield* show(
          { path: "/w/a.txt" },
          world,
          [],
          undefined,
          null,
          undefined,
          {
            last: Effect.sync(() => kept),
            keep: (place) =>
              Effect.sync(() => {
                kept = place;
              }),
          },
        );
        yield* settled(() => element.querySelector("[role=region]") !== null);
        const body = element.querySelector("[role=region]") as unknown as HTMLElement;
        const layout = lay(body);
        for (const top of [900, 901, 902, 903]) layout.scrollTo(top);
        yield* TestClock.adjust("200 millis");
        expect(topOf(kept)).toBe(903);
      }),
  );
  it.effect("does not put the place back once a finger is on the page", () =>
    Effect.gen(function* () {
      const resized: Array<() => void> = [];
      const real = globalThis.ResizeObserver;
      globalThis.ResizeObserver = class extends real {
        constructor(callback: ResizeObserverCallback) {
          super(callback);
          resized.push(() => callback([], this));
        }
      };
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          globalThis.ResizeObserver = real;
        }),
      );
      const world = yield* disk;
      yield* world.file("/w/a.txt", "one\ntwo\n");
      yield* world.state("/w/a.txt", found("/w/a.txt", 8));
      let kept: Schema.Json | null = null;
      const { element } = yield* show({ path: "/w/a.txt" }, world, [], undefined, null, undefined, {
        last: Effect.sync(() => kept),
        keep: (place) =>
          Effect.sync(() => {
            kept = place;
          }),
      });
      yield* settled(() => element.querySelector("[role=region]") !== null);
      const body = element.querySelector("[role=region]") as unknown as HTMLElement;
      const layout = lay(body);
      layout.scrollTo(900);
      // Content too short to reach the place keeps the restoring armed.
      layout.shorten(600);
      layout.detached();
      body.dispatchEvent(new dom.Event("animationstart", { bubbles: true }) as never);
      expect(layout.top()).toBe(899);
      body.dispatchEvent(new dom.Event("touchstart", { bubbles: true }) as never);
      layout.detached();
      for (const resize of resized) resize();
      expect(layout.top()).toBe(0);
    }).pipe(Effect.scoped),
  );
  it.effect.each([
    { anchors: true, top: 0 },
    { anchors: false, top: 899 },
  ])(
    "puts the place back after content above it changed, in a browser without scroll anchoring ($anchors)",
    ({ anchors, top }) =>
      Effect.gen(function* () {
        const resized: Array<() => void> = [];
        const real = globalThis.ResizeObserver;
        const css = Object.getOwnPropertyDescriptor(globalThis, "CSS");
        globalThis.ResizeObserver = class extends real {
          constructor(callback: ResizeObserverCallback) {
            super(callback);
            resized.push(() => callback([], this));
          }
        };
        Object.defineProperty(globalThis, "CSS", {
          value: { ...CSS, supports: () => anchors },
          configurable: true,
        });
        yield* Effect.addFinalizer(() =>
          Effect.sync(() => {
            globalThis.ResizeObserver = real;
            if (css !== undefined) Object.defineProperty(globalThis, "CSS", css);
          }),
        );
        const world = yield* disk;
        yield* world.file("/w/a.txt", "one\ntwo\n");
        yield* world.state("/w/a.txt", found("/w/a.txt", 8));
        let kept: Schema.Json | null = null;
        const { element } = yield* show(
          { path: "/w/a.txt" },
          world,
          [],
          undefined,
          null,
          undefined,
          {
            last: Effect.sync(() => kept),
            keep: (place) =>
              Effect.sync(() => {
                kept = place;
              }),
          },
        );
        yield* settled(() => element.querySelector("[role=region]") !== null);
        const body = element.querySelector("[role=region]") as unknown as HTMLElement;
        const layout = lay(body);
        layout.scrollTo(900);
        layout.detached();
        body.dispatchEvent(new dom.Event("animationstart", { bubbles: true }) as never);
        expect(layout.top()).toBe(899);
        // A picture above the place loads, and the page moves the content down without a scroll event.
        layout.detached();
        for (const resize of resized) resize();
        expect(layout.top()).toBe(top);
        // Once the reader touches the page, a picture that loads above it does not write scrollTop under the finger.
        body.dispatchEvent(new dom.Event("touchstart", { bubbles: true }) as never);
        layout.detached();
        for (const resize of resized) resize();
        expect(layout.top()).toBe(0);
      }).pipe(Effect.scoped),
  );
});

describe("OwnPlace", () => {
  const tab = (first: Schema.Json | null) => {
    let kept = first;
    return {
      kept: () => kept,
      place: {
        last: Effect.sync(() => kept),
        keep: (place: Schema.Json) =>
          Effect.sync(() => {
            kept = place;
          }),
      },
    };
  };

  it.effect(
    "is read by its view and for its path only, and stands beside the place of a text",
    () =>
      Effect.gen(function* () {
        const text = { path: "/w/a.pdf", top: 900, block: { path: [3], offset: 20 } };
        const { kept, place } = tab({ views: { "pico/files-ui/text": text } });
        const of = (viewer: string | undefined, path: string) =>
          Effect.provideService(OwnPlace.of(viewer, path), TabPlace, place);
        const own = yield* of("acme/pages", "/w/a.pdf");
        expect(yield* own.last).toBe(null);
        yield* own.keep({ page: 7 });
        expect(yield* own.last).toStrictEqual({ page: 7 });
        expect(kept()).toStrictEqual({
          views: {
            "pico/files-ui/text": text,
            "acme/pages": { path: "/w/a.pdf", own: { page: 7 } },
          },
        });
        expect(yield* (yield* of("acme/pages", "/w/b.pdf")).last).toBe(null);
        expect(yield* (yield* of("acme/other", "/w/a.pdf")).last).toBe(null);
        expect(yield* (yield* of("pico/files-ui/text", "/w/a.pdf")).last).toBe(null);
        const before = kept();
        const alone = yield* of(undefined, "/w/a.pdf");
        yield* alone.keep({ page: 1 });
        expect(yield* alone.last).toBe(null);
        expect(kept()).toStrictEqual(before);
      }),
  );

  it.effect("stays when the reader scrolls a text of the same tab", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      yield* world.file("/w/a.txt", "one\ntwo\n");
      yield* world.state("/w/a.txt", found("/w/a.txt", 8));
      const own = { path: "/w/a.txt", own: { page: 7 } };
      const { kept, place } = tab({ views: { "acme/pages": own } });
      const { element } = yield* show(
        { path: "/w/a.txt" },
        world,
        [],
        undefined,
        null,
        undefined,
        place,
      );
      yield* settled(() => element.querySelector("[role=region]") !== null);
      lay(element.querySelector("[role=region]") as unknown as HTMLElement).scrollTo(900);
      const { views } = kept() as { readonly views: Record<string, unknown> };
      expect(views["acme/pages"]).toStrictEqual(own);
      expect(Object.keys(views).length).toBe(2);
    }),
  );
});
