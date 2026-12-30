// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { matchItems } from "@usepico/palette-ui/api";
import { key, settle, show, sourceOf, type } from "../test/palette.ts";

const open = { feature: "acme/notes/note", where: "reveal" as const };
const tabs = [{ feature: "acme/settings/page", props: {}, title: "Settings" }];

describe("the search box", () => {
  it.effect("hands the place inside the tab that an item names to the tab it opens", () =>
    Effect.gen(function* () {
      const found = sourceOf("acme/notes", "notes", "Notes", {
        search: (query) =>
          Stream.make(
            matchItems(query, [
              {
                id: "1",
                label: "Fix flaky layout test",
                run: Effect.succeed({ ...open, props: { id: "1" }, at: { line: 40 } }),
              },
            ]),
          ),
      });
      const { element, run, opened } = yield* show({ plugins: [found], tabs });
      yield* run("pico/palette-ui/open");
      yield* settle;
      type(element, "layout");
      yield* settle;
      key(element, "Enter");
      yield* settle;
      expect(opened).toStrictEqual([
        { feature: "acme/notes/note", props: { id: "1" }, where: "reveal", at: { line: 40 } },
      ]);
    }),
  );
});
