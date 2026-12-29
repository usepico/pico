// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { sessionId, settled } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { markdownUi } from "@usepico/markdown-ui/testing";
import { Links, UiPlugin } from "@usepico/ui/client";
import { daemonDouble, reply, said, show } from "../test/conversation.ts";
import type { Window } from "happy-dom";

const s2 = sessionId(2);
const dom = globalThis as unknown as Window;

// Claims a link that is a path and names the folder its text reads from.
const notesUi = UiPlugin.define(UiPlugin.api("acme/notes-ui", {}), {
  hooks: [
    Links.on("final", (link) =>
      link.target === null && link.base !== null
        ? { ...link, target: { feature: "acme/notes-ui/note-page", props: { base: link.base } } }
        : link,
    ),
  ],
});

it.effect(
  "gives the links of a reply the working directory of its session as their base once pico lists the session, without holding the rows back until then",
  () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.commit([
        said("where"),
        reply(1_000, [{ type: "text", text: "See [app](src/app.ts:12)" }]),
      ]);
      const { element, opened } = yield* show(double, s1, [markdownUi, notesUi]);
      yield* settled(() => element.querySelector('[aria-label="Agent"] a') !== null);
      expect(element.querySelector('[aria-label="Agent"] a')?.getAttribute("role")).toBeNull();
      yield* double.list([
        { id: s2, cwd: "/tmp/other" },
        { id: s1, cwd: "/tmp/w" },
      ]);
      yield* settled(() => element.querySelector('a[role="link"]') !== null);
      element
        .querySelector("a")
        ?.dispatchEvent(new dom.MouseEvent("click", { bubbles: true, button: 0 }));
      yield* settled(() => opened.length === 1);
      expect(opened).toStrictEqual([
        {
          feature: "acme/notes-ui/note-page",
          props: { base: "/tmp/w" },
          where: "reuse",
        },
      ]);
    }),
);
