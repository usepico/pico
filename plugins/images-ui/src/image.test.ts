// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import * as TestClock from "effect/testing/TestClock";
import { ImageRef } from "@usepico/images/api";
import { Image } from "@usepico/images-ui/api";
import { settled, show } from "../test/image.ts";

const imageOf = (hash: string, width: number, height: number) =>
  Schema.decodeSync(ImageRef)({
    session: "01KDVDNA006WS0A7AS7VS1T4T1",
    hash: hash.repeat(64),
    mime: "image/png",
    width,
    height,
  });
const chart = imageOf("a", 1568, 980);
const bytes = new Uint8Array([1, 2, 3]);
const read = { mime: "image/png", data: bytes } as const;
const offline = { _tag: "Offline", reason: "not connected to pico/server yet" } as const;

describe("ImageView", () => {
  it.effect(
    "holds an empty box of the image's size while it reads the image once by its reference, then shows the bytes in that box with the alt text",
    () =>
      Effect.gen(function* () {
        const { element, live, asked, answer } = yield* show(chart);
        yield* settled(() => asked.length > 0);
        const box = () => element.querySelector("p > span");
        const size = () => [
          box()?.getAttribute("aria-busy"),
          box()?.getAttribute("style")?.replaceAll(/\s/gu, ""),
        ];
        const style = "width:1568px;aspect-ratio:1568/980;";
        expect(size()).toStrictEqual(["true", style]);
        expect([element.textContent, element.querySelector("img")]).toStrictEqual(["", null]);

        yield* answer(read);
        yield* settled(() => element.querySelector("img") !== null);
        expect(size()).toStrictEqual(["false", style]);
        const img = box()?.querySelector("img");
        expect(img?.getAttribute("alt")).toBe("A chart");
        const blob = live.get(img?.getAttribute("src") ?? "");
        expect(blob?.type).toBe("image/png");
        expect(
          new Uint8Array(
            yield* Effect.promise(async () => blob?.arrayBuffer() ?? new ArrayBuffer()),
          ),
        ).toStrictEqual(bytes);
        expect(asked).toStrictEqual([
          ["pico/images/read", { session: chart.session, hash: chart.hash }],
        ]);
      }),
  );

  it.effect(
    "says in one line that the image shows once pico is connected, asks again each second, and shows it on the first answer",
    () =>
      Effect.gen(function* () {
        const { element, asked, answer } = yield* show(chart);
        yield* answer(offline);
        yield* settled(() => element.textContent !== "");
        expect(element.textContent).toBe("Image available when connected to pico");
        expect(element.querySelector("[style]")).toBeNull();
        expect(asked.length).toBe(1);

        yield* TestClock.adjust("999 millis");
        expect(asked.length).toBe(1);
        yield* answer(offline);
        yield* TestClock.adjust("1 millis");
        yield* settled(() => asked.length === 2);
        expect(element.textContent).toBe("Image available when connected to pico");
        yield* answer(read);
        yield* TestClock.adjust("1 second");
        yield* settled(() => element.querySelector("img") !== null);
        expect([element.textContent, asked.length]).toStrictEqual(["", 3]);
        yield* TestClock.adjust("1 minute");
        expect(asked.length).toBe(3);
      }),
  );

  it.effect("says in one line why the image could not be read, and does not ask again", () =>
    Effect.gen(function* () {
      const { element, asked, answer } = yield* show(chart);
      yield* answer({ _tag: "Failed", message: "the image file is missing or damaged" });
      yield* settled(() => element.textContent !== "");
      expect(element.querySelector('[role="alert"]')?.textContent).toBe(
        "The image could not be loaded: the image file is missing or damaged",
      );
      expect(element.querySelector("[style], img")).toBeNull();
      yield* TestClock.adjust("1 minute");
      expect(asked.length).toBe(1);
    }),
  );

  it.effect(
    "gives up an image's object URL once another image takes its place and once the view is gone",
    () =>
      Effect.gen(function* () {
        const { element, live, asked, answer, change } = yield* show(chart);
        const source = () => element.querySelector("img")?.getAttribute("src");
        yield* answer(read);
        yield* settled(() => source() !== undefined);
        const first = source();
        expect([...live.keys()]).toStrictEqual([first]);

        change(imageOf("b", 40, 40));
        yield* settled(() => asked.length === 2 && live.size === 0 && source() === undefined);
        expect([asked.length, live.size, source()]).toStrictEqual([2, 0, undefined]);
        expect(element.querySelector("p > span")?.getAttribute("aria-busy")).toBe("true");
        yield* answer(read);
        yield* settled(() => source() !== undefined);
        expect(source()).not.toBe(first);
        expect([...live.keys()]).toStrictEqual([source()]);

        change(null);
        yield* settled(() => live.size === 0);
        expect([live.size, element.querySelector("img")]).toStrictEqual([0, null]);
      }),
  );
});

describe("the embed of pico/images-ui/image", () => {
  it.effect("draws the image its data is the reference of, as ImageView does", () =>
    Effect.gen(function* () {
      const { element, asked, answer } = yield* show(null, chart);
      yield* answer(read);
      yield* settled(() => element.querySelector("img") !== null);
      expect(element.querySelector("img")?.getAttribute("alt")).toBe("A chart");
      expect(asked).toStrictEqual([
        ["pico/images/read", { session: chart.session, hash: chart.hash }],
      ]);
    }),
  );

  it.effect("draws through the Image another plugin provides in place of pico/images-ui's", () =>
    Effect.gen(function* () {
      const Replacement = Html.component({
        name: "Replacement",
        props: Image.props,
        model: Schema.Struct({}),
        message: Schema.Never,
      }).make({
        init: () => ({}),
        update: ($) => $.model,
        view: (h) => h.b.children(`Replaced: ${h.props.alt}`),
      });
      const { element, asked } = yield* show(null, chart, Image.toLayer(Replacement));
      yield* settled(() => element.textContent !== "");
      expect([element.textContent, element.querySelector("img"), asked]).toStrictEqual([
        "Replaced: A chart",
        null,
        [],
      ]);
    }),
  );

  it.effect("shows the alt text, and reads nothing, when its data is no image reference", () =>
    Effect.gen(function* () {
      const { element, asked } = yield* show(null, { hash: "short", width: "wide" });
      yield* settled(() => element.textContent !== "");
      expect([element.textContent, element.querySelector("img"), asked]).toStrictEqual([
        "A chart",
        null,
        [],
      ]);
    }),
  );
});
