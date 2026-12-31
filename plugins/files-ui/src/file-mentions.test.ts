import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import filesUi from "@usepico/files-ui/ui";
import { writeMention } from "@usepico/mentions/api";
import { Links, UiPlugin } from "@usepico/ui/client";
import { claimedTarget } from "@usepico/ui/testing";

const type = "pico/files-tools/file";
const hrefOf = (id: string, kind = type) =>
  writeMention({ label: "x", type: kind, id }).slice(5, -1);

const idCases = [
  ["spaces", "/Users/me/harbor/my notes 2.md"],
  ["Chinese", "/Users/me/港口/登录.ts"],
  ["a percent sign", "/x/100%/a%zz.md"],
  ["a question mark", "/x/what?.md"],
  ["a hash", "/x/#1.md"],
  ["an ampersand", "/x/a&b.md"],
  ["parentheses", "/x/f(1).ts"],
  ["a line suffix", "/x/notes:12"],
  ["a folder", "/x/harbor/"],
] as const;

for (const [name, path] of idCases)
  it.effect(`opens a file mention with ${name} on the file page at the path as written`, () =>
    Effect.gen(function* () {
      expect(yield* claimedTarget([filesUi], { href: hrefOf(path) })).toStrictEqual({
        feature: "pico/files-ui/file-page",
        props: { path },
      });
    }),
  );

const unclaimed = [
  ["a relative path", hrefOf("src/a.ts")],
  ["a home path", hrefOf("~/a.ts")],
  ["another type", hrefOf("/x/a.ts", "acme/words/word")],
  ["a mention without an id", `mention:${type}`],
  ["a mention with a second parameter", `mention:${type}?id=%2Fa&line=2`],
] as const;

for (const [name, href] of unclaimed)
  it.effect(`claims nothing for ${name}`, () =>
    Effect.gen(function* () {
      expect(yield* claimedTarget([filesUi], { href })).toBeNull();
    }),
  );

it.effect("leaves a file mention to a plugin that claims it in the extend stage", () =>
  Effect.gen(function* () {
    const notesUi = UiPlugin.define(UiPlugin.api("acme/notes-ui", {}), {
      hooks: [
        Links.on("extend", (link) =>
          link.target === null && link.href.startsWith(`mention:${type}`)
            ? { ...link, target: { feature: "acme/notes-ui/note", props: {} } }
            : link,
        ),
      ],
    });
    expect(yield* claimedTarget([filesUi, notesUi], { href: hrefOf("/x/a.ts") })).toStrictEqual({
      feature: "acme/notes-ui/note",
      props: {},
    });
  }),
);

const handlers = filesUi.hooks.filter(({ hook }) => hook === "pico/ui/links") as ReadonlyArray<{
  readonly stage: string;
  readonly run: (link: unknown) => unknown;
}>;

it("claims file mentions in the final stage, and leaves a link that has a target as it is", () => {
  const taken = {
    href: hrefOf("/x/a.ts"),
    base: null,
    target: { feature: "acme/x/page", props: {} },
  };
  expect(handlers.map(({ stage }) => stage)).toStrictEqual(["final", "final"]);
  expect(handlers.map(({ run }) => run(taken))).toStrictEqual([taken, taken]);
});
