import { expect, it } from "@effect/vitest";
import { embedsOf } from "./embeds.ts";

const pathsOf = (text: string, base = "/w/docs") =>
  embedsOf(text, base).map(({ path, type, data }) => ({ path, type, data }));

const type = "pico/markdown-preview/picture";

it("gives each picture that is a path an embed with the absolute path its destination names from the file's folder, and none to a web address, another scheme or a picture in code", () => {
  expect(
    pathsOf(
      [
        "![Dock](img/dock.png) ![](../logo.svg) ![x](/abs/photo.jpg) ![y](~/pics/a.webp)",
        "![z](<img/two words.png>) ![q](img/two%20words.png) ![r](img/dock.png:12)",
        "![w](https://example.com/w.png) ![v](data:image/png;base64,AAAA) ![u](//example.com/u.png)",
        "`![c](code.png)`",
      ].join("\n\n"),
    ),
  ).toStrictEqual([
    { path: "img/dock.png", type, data: { path: "/w/docs/img/dock.png" } },
    { path: "../logo.svg", type, data: { path: "/w/logo.svg" } },
    { path: "/abs/photo.jpg", type, data: { path: "/abs/photo.jpg" } },
    { path: "~/pics/a.webp", type, data: { path: "~/pics/a.webp" } },
    { path: "img/two words.png", type, data: { path: "/w/docs/img/two words.png" } },
    { path: "img/two%20words.png", type, data: { path: "/w/docs/img/two words.png" } },
    { path: "img/dock.png:12", type, data: { path: "/w/docs/img/dock.png" } },
  ]);
});

it("gives the same embeds for the same text and another folder's paths for another folder", () => {
  const text = "![a](a.png)";
  expect(embedsOf(text, "/w/docs")).toBe(embedsOf(text, "/w/docs"));
  expect(pathsOf(text, "/other")[0]?.data).toStrictEqual({ path: "/other/a.png" });
  expect(pathsOf(text, "/w/docs")[0]?.data).toStrictEqual({ path: "/w/docs/a.png" });
});
