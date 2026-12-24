// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { sessionId, settled } from "@usepico/composer-ui/testing";
import { imagesUi } from "@usepico/images-ui/testing";
import { clickText, daemonDouble, entry, show, stepsOf } from "../test/conversation.ts";

const s1 = sessionId(1);
const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };

const imageOf = (hash: string) => ({
  session: s1,
  hash: hash.repeat(64),
  mime: "image/png",
  width: 40,
  height: 20,
});

// The entries of a run that called look once, with the given images in its result.
const looked = (images?: ReadonlyArray<Schema.Json>) => [
  entry(s1, "model", { model }, "model"),
  entry(s1, "input", { from: "pico/server", text: "look" }, "01KDVDNAZ9GMVY4WD7SY5WV001"),
  entry(s1, "run-start", {}),
  entry(s1, "model-result", {
    _tag: "Reply",
    model,
    content: [{ type: "call", id: "call-1", name: "look", input: {} }],
    stop: "end",
    usage,
    seen: 1,
  }),
  entry(s1, "tool-result", {
    call: "call-1",
    failed: false,
    text: "three images",
    ...(images !== undefined && { images }),
    action: "acme/camera/look",
    output: { shots: 3 },
  }),
  entry(s1, "run-end", { _tag: "Done" }, null, 2_000),
];

// A daemon whose pico/images/read answers one byte for each image, and the hashes it was asked for.
const withImages = (double: Effect.Success<typeof daemonDouble>) => {
  const read: Array<string> = [];
  const call = ((action: { readonly name: string }, input: { readonly hash: string }) =>
    Effect.suspend((): Effect.Effect<unknown, unknown> => {
      if (action.name !== "pico/images/read")
        return double.daemon.call(action as never, input as never);
      read.push(input.hash.charAt(0));
      return Effect.succeed({ mime: "image/png", data: new Uint8Array([1]) });
    })) as never;
  return { read, double: { ...double, daemon: { ...double.daemon, call } } };
};

const opened = (images?: ReadonlyArray<Schema.Json>) =>
  Effect.gen(function* () {
    const { read, double } = withImages(yield* daemonDouble);
    yield* double.commit(looked(images));
    const { element } = yield* show(double, s1, [imagesUi]);
    yield* settled(() => element.textContent?.includes("Worked for") === true);
    clickText(element, "Worked for 2s");
    yield* settled(() => stepsOf(element).includes("look"));
    yield* settled(() => read.length > 0);
    const readClosed = [...read];
    clickText(element, "look");
    yield* settled(
      () =>
        element.querySelector('[aria-label="Output"]') !== null &&
        element.querySelectorAll("img").length === (images?.length ?? 0),
    );
    const detail = element.querySelector('[aria-label="Result"]')?.parentElement;
    return {
      read,
      readClosed,
      detail: [...(detail?.children ?? [])].map(
        (each) =>
          each.getAttribute("aria-label") ??
          each.querySelector("img")?.getAttribute("alt") ??
          each.textContent,
      ),
    };
  });

it.effect(
  "shows the images of a tool result in the opened row, right after the result's text and in the result's order, also one that is there twice, and reads none of them while the row is closed",
  () =>
    Effect.gen(function* () {
      const { read, readClosed, detail } = yield* opened(["b", "a", "b"].map(imageOf));
      expect(readClosed).toStrictEqual([]);
      expect(read).toStrictEqual(["b", "a", "b"]);
      const image = "Image from look";
      expect(detail).toStrictEqual(["Input", "Result", image, image, image, "Action", "Output"]);
    }),
);

it.effect("shows a tool result without images as its text, action and output alone", () =>
  Effect.gen(function* () {
    const { read, detail } = yield* opened();
    expect(detail).toStrictEqual(["Input", "Result", "Action", "Output"]);
    expect(read).toStrictEqual([]);
  }),
);

it.effect("shows the images of a row that was opened before its result's content came", () =>
  Effect.gen(function* () {
    const { read, double } = withImages(yield* daemonDouble);
    yield* double.answering.close;
    yield* double.commit(looked([imageOf("a")]));
    const { element } = yield* show(double, s1, [imagesUi]);
    yield* settled(() => element.textContent?.includes("Worked for") === true);
    clickText(element, "Worked for 2s");
    yield* settled(() => stepsOf(element).includes("look"));
    clickText(element, "look");
    const result = () => element.querySelector('[aria-label="Result"]')?.textContent;
    yield* settled(() => result() !== undefined);
    expect([result(), read, element.querySelector("img")]).toStrictEqual(["Loading…", [], null]);

    yield* double.answering.open;
    yield* settled(() => element.querySelector("img") !== null);
    expect([result(), read]).toStrictEqual(["three images", ["a"]]);
    expect(element.querySelector("img")?.getAttribute("alt")).toBe("Image from look");
  }),
);

it.effect(
  "shows the images of a row that was opened while pico was away once pico is back, without another click",
  () =>
    Effect.gen(function* () {
      const { read, double } = withImages(yield* daemonDouble);
      yield* double.commit(looked([imageOf("a")]));
      const { element } = yield* show(double, s1, [imagesUi]);
      yield* settled(() => element.textContent?.includes("Worked for") === true);
      yield* double.disconnect;
      clickText(element, "Worked for 2s");
      yield* settled(() => stepsOf(element).includes("look"));
      clickText(element, "look");
      const status = () => element.querySelector('[role="status"]')?.textContent;
      const result = () => element.querySelector('[aria-label="Result"]')?.textContent;
      yield* settled(() => status() !== undefined && result() !== undefined);
      expect([status(), result(), read, element.querySelector("img")]).toStrictEqual([
        "Available when connected to pico",
        "Not loaded",
        [],
        null,
      ]);

      yield* double.reconnect;
      yield* settled(() => element.querySelector("img") !== null);
      expect([status(), result(), read]).toStrictEqual([undefined, "three images", ["a"]]);
      expect(element.querySelector("img")?.getAttribute("alt")).toBe("Image from look");
    }),
);
