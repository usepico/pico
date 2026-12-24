// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Element } from "happy-dom";
import { settled } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { imagesUi } from "@usepico/images-ui/testing";
import { markdownUi } from "@usepico/markdown-ui/testing";
import { daemonDouble, reply, said, show, withImages } from "../test/conversation.ts";

const imageAt = (path: string, hash: string) => ({
  path,
  session: s1,
  hash: hash.repeat(64),
  mime: "image/png",
  width: 40,
  height: 20,
});

it.effect(
  "shows the images of a reply where its texts have them, each row from the reply's references, and an image the reply keeps no reference for as a link",
  () =>
    Effect.gen(function* () {
      const { read, double } = withImages(yield* daemonDouble);
      yield* double.commit([
        said("show me"),
        reply(
          1_000,
          [
            { type: "text", text: "Here: ![shot](/a.png) done" },
            { type: "text", text: "![b](/b.png) and ![web](https://example.com/c.png)" },
          ],
          [imageAt("/a.png", "a"), imageAt("/b.png", "b")],
        ),
        reply(2_000, [{ type: "text", text: "Again: ![shot](/a.png)" }]),
      ]);
      const { element } = yield* show(double, s1, [markdownUi, imagesUi]);
      yield* settled(
        () => element.querySelectorAll("img").length === 2 && element.querySelector("a") !== null,
      );
      const parts = [...element.querySelectorAll('[aria-label="Agent"] p')].map((paragraph) =>
        [...paragraph.childNodes].map((node) => {
          const child = node as unknown as Element;
          const img = child.querySelector?.("img");
          return img
            ? { image: img.getAttribute("alt") }
            : child.tagName === "A"
              ? { link: child.textContent }
              : child.textContent;
        }),
      );
      expect(parts).toStrictEqual([
        ["Here: ", { image: "shot" }, " done"],
        [{ image: "b" }, " and ", { link: "web" }],
        ["Again: ", { link: "shot" }],
      ]);
      expect(read).toStrictEqual(["a", "b"]);
    }),
);
