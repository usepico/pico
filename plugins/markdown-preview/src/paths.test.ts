import { expect, it } from "@effect/vitest";
import { folderOf, isMarkdown } from "@usepico/markdown-preview/paths";

it("takes a name ending in .md or .markdown, in any case, as markdown, and no other", () => {
  expect(
    ["/w/README.md", "/w/NOTES.MD", "/w/a.markdown", "~/x/B.Markdown"].map(isMarkdown),
  ).toStrictEqual([true, true, true, true]);
  expect(["/w/a.txt", "/w/a.mdx", "/w/a.md.bak", "/w/md", "/w/amd"].map(isMarkdown)).toStrictEqual([
    false,
    false,
    false,
    false,
    false,
  ]);
});

it("names the folder of a file, which is / for a file in the root and ~ for one in the home", () => {
  expect(["/w/docs/guide.md", "/README.md", "~/notes.md", "~/x/y.md"].map(folderOf)).toStrictEqual([
    "/w/docs",
    "/",
    "~",
    "~/x",
  ]);
});
