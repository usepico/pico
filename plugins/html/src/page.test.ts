// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { settled, show } from "../test/page.ts";

const ref = { session: "01KDVDNA006WS0A7AS7VS1T4T1", hash: "a".repeat(64), name: "tides.html" };
const page = { path: "/home/data/html/s/h/tides.html", text: "<h1>Harbor tides</h1>" };
const offline = { _tag: "Offline", reason: "not connected to pico/server yet" } as const;

const titleOf = (element: {
  querySelector: (selector: string) => { textContent: string | null } | null;
}) => element.querySelector("p > span > span > span");

describe("PageEmbed", () => {
  it.effect(
    "shows the title alone while it reads the copy once, then the page under a row with an Open button that opens the copy beside",
    () =>
      Effect.gen(function* () {
        const { element, asked, opened, answer } = yield* show(ref);
        yield* settled(() => asked.length > 0);
        const root = () => element.querySelector("p > span");
        expect([root()?.getAttribute("aria-busy"), element.textContent]).toStrictEqual([
          "true",
          "Tides",
        ]);
        expect(element.querySelector("button, [data-frame]")).toBeNull();

        yield* answer(page);
        yield* settled(() => element.querySelector("button") !== null);
        expect(root()?.getAttribute("aria-busy")).toBe("false");
        expect(titleOf(element)?.textContent).toBe("Tides");
        const button = element.querySelector("button");
        expect([button?.textContent, button?.getAttribute("aria-label")]).toStrictEqual([
          "Open",
          "Open Tides",
        ]);
        const frame = element.querySelector("[data-frame]");
        expect([frame?.getAttribute("data-frame"), frame?.textContent]).toStrictEqual([
          "Tides",
          page.text,
        ]);
        expect(asked).toStrictEqual([["pico/html/read", ref]]);

        (button as HTMLElement | null)?.click();
        yield* settled(() => opened.length > 0);
        expect(opened).toStrictEqual([
          { feature: "pico/files-ui/file-page", props: { path: page.path }, where: "beside" },
        ]);
      }),
  );

  it.effect("names the file when the alt text is empty", () =>
    Effect.gen(function* () {
      const { element, answer } = yield* show(ref, "");
      yield* answer(page);
      yield* settled(() => element.querySelector("button") !== null);
      expect(element.querySelector("button")?.getAttribute("aria-label")).toBe("Open tides.html");
    }),
  );

  it.effect("does not follow the link it stands in when Open is clicked", () =>
    Effect.gen(function* () {
      const { element, answer } = yield* show(ref, "Tides", true);
      yield* answer(page);
      yield* settled(() => element.querySelector("button") !== null);
      const dom = globalThis as unknown as {
        MouseEvent: new (type: string, init: object) => { readonly defaultPrevented: boolean };
      };
      const click = new dom.MouseEvent("click", { bubbles: true, cancelable: true });
      element.querySelector("button")?.dispatchEvent(click as never);
      yield* settled(() => click.defaultPrevented);
      expect(click.defaultPrevented).toBe(true);
    }),
  );

  it.effect(
    "says in one line that the page shows once pico is connected, asks again each second, and shows it on the first answer",
    () =>
      Effect.gen(function* () {
        const { element, asked, answer } = yield* show(ref);
        yield* answer(offline);
        yield* settled(() => element.textContent !== "Tides");
        expect(element.textContent).toBe("Page available when connected to pico");
        expect(element.querySelector('[role="status"]')).not.toBeNull();
        expect(asked.length).toBe(1);

        yield* TestClock.adjust("999 millis");
        expect(asked.length).toBe(1);
        yield* answer(page);
        yield* TestClock.adjust("1 millis");
        yield* settled(() => element.querySelector("[data-frame]") !== null);
        expect(asked.length).toBe(2);
      }),
  );

  it.effect(
    "says why the copy could not be read, keeps the row, offers no Open and asks once",
    () =>
      Effect.gen(function* () {
        const { element, asked, answer } = yield* show(ref);
        yield* answer({ _tag: "Failed", message: "the page file is missing or damaged" });
        yield* settled(() => element.querySelector('[role="alert"]') !== null);
        expect(element.querySelector('[role="alert"]')?.textContent).toBe(
          "The page could not be loaded: the page file is missing or damaged",
        );
        expect([
          titleOf(element)?.textContent,
          element.querySelector("button, [data-frame]"),
        ]).toStrictEqual(["Tides", null]);
        yield* TestClock.adjust("1 minute");
        expect(asked.length).toBe(1);
      }),
  );

  it.effect("shows the alt text and asks for nothing when the data is no page reference", () =>
    Effect.gen(function* () {
      const { element, asked } = yield* show({ session: "x" });
      yield* settled(() => element.textContent === "Tides");
      expect([element.textContent, asked]).toStrictEqual(["Tides", []]);
    }),
  );
});
