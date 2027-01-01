// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { settled } from "@usepico/composer-ui/testing";
import { rowTypes } from "@usepico/conversation-ui/api";
import { foldRows, seedRows } from "@usepico/conversation-ui/rows";
import { s1 } from "@usepico/conversation-ui/testing";
import { imagesUi } from "@usepico/images-ui/testing";
import type { UiPlugin } from "@usepico/ui/client";
import { daemonDouble, entry, imageOf, show, withImages } from "../test/conversation.ts";

const sent = (text: string, images: ReadonlyArray<Schema.Json>) =>
  entry(s1, "input", { from: "pico/server", text, images }, "01KDVDNAZ9GMVY4WD7SY5WV001");

// Shows one sent message, and answers its row's parts from top to bottom, each image as its alt text
// and the widest it is drawn.
const shown = (
  text: string,
  images: ReadonlyArray<Schema.Json>,
  plugins: ReadonlyArray<UiPlugin.Defined> = [imagesUi],
) =>
  Effect.gen(function* () {
    const { read, double } = withImages(yield* daemonDouble);
    yield* double.commit([sent(text, images)]);
    const { element } = yield* show(double, s1, plugins);
    const row = () => element.querySelector('[aria-label="User"]');
    yield* settled(() => row() !== null);
    yield* settled(() => row()?.querySelectorAll("img").length === images.length);
    const [label, ...parts] = [...(row()?.children ?? [])];
    return {
      read,
      label: label?.textContent,
      parts: parts.map((part) =>
        part.localName === "p"
          ? part.textContent
          : [...part.children].map((image) => [
              image.querySelector("img")?.getAttribute("alt") ?? image.textContent,
              image.getAttribute("style")?.replaceAll(/[\s;]/gu, ""),
            ]),
      ),
    };
  });

it.effect(
  "shows the images of a sent message above its text in the order sent, also one that is there twice, at most 320 px tall in their own shape and never larger than they are",
  () =>
    Effect.gen(function* () {
      const images = [imageOf("b", 1568, 980), imageOf("a", 40, 20), imageOf("b", 1568, 980)];
      const { read, label, parts } = yield* shown("why is it crooked?", images);
      const wide = ["Attached image", "--image-width:512px"];
      expect([label, parts]).toStrictEqual([
        "User",
        [[wide, ["Attached image", "--image-width:40px"], wide], "why is it crooked?"],
      ]);
      expect(read).toStrictEqual(["b", "a", "b"]);
    }),
);

it.effect("shows a message that is only an image without an empty text", () =>
  Effect.gen(function* () {
    const { parts } = yield* shown("", [imageOf("a", 300, 960)]);
    expect(parts).toStrictEqual([[["Attached image", "--image-width:100px"]]]);
  }),
);

it.effect(
  "keeps a narrow image within 320 px, whose width for that is no whole number of pixels",
  () =>
    Effect.gen(function* () {
      const { parts } = yield* shown("", [imageOf("a", 40, 1024)]);
      expect(parts).toStrictEqual([[["Attached image", "--image-width:12.5px"]]]);
    }),
);

it.effect("says that the image is not available while no plugin draws images", () =>
  Effect.gen(function* () {
    const { read, parts } = yield* shown("look", [imageOf("a")], []);
    expect(parts).toStrictEqual([[["The image is not available", "--image-width:40px"]], "look"]);
    expect(read).toStrictEqual([]);
  }),
);

it("gives the user's row the references of the images, and no images when none were sent", () => {
  const data = (entries: Parameters<typeof seedRows>[0]) =>
    foldRows(seedRows(entries)).map((row) => [row.type, row.data]);
  expect(data([sent("look", [imageOf("a")])])).toStrictEqual([
    [rowTypes.user, { text: "look", images: [imageOf("a")], at: 0 }],
  ]);
  const plain = entry(
    s1,
    "input",
    { from: "pico/server", text: "hi" },
    "01KDVDNAZ9GMVY4WD7SY5WV002",
  );
  expect(data([plain])).toStrictEqual([[rowTypes.user, { text: "hi", at: 0 }]]);
});
