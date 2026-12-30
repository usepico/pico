// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { Element as DomElement } from "happy-dom";
import { PanelId } from "@usepico/ui/client";
import { matchItems } from "@usepico/palette-ui/api";
import { dom, key, settle, show, shownIn, sourceOf, type } from "../test/palette.ts";

const page = { feature: "acme/notes/note", props: { id: "1" } };

const heard = (asked: Array<unknown>) =>
  sourceOf(
    "acme/notes",
    "notes",
    "Notes",
    {
      search: (query, asker) => {
        asked.push([query, asker?.panel ?? null, asker?.tabs ?? null]);
        return Stream.make(
          matchItems(query, [
            {
              id: "1",
              label: "Fix flaky layout test",
              detail: "harbor",
              tab: page,
              run: Effect.succeed({ ...page, where: "reveal" as const }),
            },
            {
              id: "2",
              label: "Draft the launch post",
              detail: "website",
              tab: { feature: "acme/notes/note", props: { id: "2" } },
              run: Effect.succeed({
                feature: "acme/notes/note",
                props: { id: "2" },
                where: "reveal" as const,
              }),
            },
          ]),
        );
      },
    },
    undefined,
    ["sources", "new-tab"],
  );

const dialog = (element: DomElement) => element.querySelector("dialog");
const isOpen = (element: DomElement) => dialog(element)?.hasAttribute("open") === true;
const left = PanelId.make("left");
const right = PanelId.make("right");

describe("the New tab box", () => {
  it.effect(
    "opens on a request as New tab, with its marker, field and the key that closes it, and Mod+K opens the Search box with none of them",
    () =>
      Effect.gen(function* () {
        const { element, request, run } = yield* show({
          plugins: [heard([])],
          tabs: [{ feature: "acme/settings/page", props: {}, title: "Settings" }],
        });
        yield* request(left);
        yield* settle;
        expect(isOpen(element)).toBe(true);
        expect(dialog(element)?.getAttribute("aria-label")).toBe("New tab");
        expect(dialog(element)?.getAttribute("data-command")).toBe("pico/ui/open-tab");
        expect(element.querySelector("input")?.getAttribute("placeholder")).toBe(
          "Search sessions and pages",
        );
        expect(
          [...element.querySelectorAll("span")].filter((each) => each.textContent === "New tab"),
        ).toHaveLength(1);
        expect(shownIn(element).map(({ group }) => group)).toStrictEqual(["Notes", "Pages"]);

        key(element, "Escape");
        dialog(element)?.dispatchEvent(new dom.Event("cancel", { cancelable: true }) as never);
        yield* settle;
        expect(isOpen(element)).toBe(false);

        yield* run("pico/palette-ui/open");
        yield* settle;
        expect(dialog(element)?.getAttribute("aria-label")).toBe("Search");
        expect(dialog(element)?.getAttribute("data-command")).toBe("pico/palette-ui/open");
        expect(shownIn(element).map(({ group }) => group)).toStrictEqual([
          "Notes",
          "Commands",
          "Pages",
        ]);
        expect(
          [...element.querySelectorAll("span")].filter((each) => each.textContent === "New tab"),
        ).toHaveLength(0);
        expect(element.querySelector("input")?.getAttribute("placeholder")).toBe(
          "Search sessions and commands",
        );
      }),
  );

  it.effect("closes on a second request, also from another Panel", () =>
    Effect.gen(function* () {
      const { element, request } = yield* show({ plugins: [heard([])] });
      yield* request(left);
      yield* settle;
      yield* request(right);
      yield* settle;
      expect(isOpen(element)).toBe(false);
    }),
  );

  it.effect(
    "opens the tab of a row that is slow to run in the Panel that was asked, though the box has opened again for another Panel",
    () =>
      Effect.gen(function* () {
        const release = yield* Deferred.make<void>();
        const slow = sourceOf(
          "acme/slow",
          "slow",
          "Slow",
          {
            search: () =>
              Stream.make([
                {
                  id: "s",
                  label: "Slow row",
                  run: Effect.as(Deferred.await(release), { ...page, where: "tab" as const }),
                },
              ]),
          },
          undefined,
          ["new-tab"],
        );
        const { element, request, opened } = yield* show({ plugins: [slow] });
        yield* request(right);
        yield* settle;
        key(element, "Enter");
        yield* settle;
        yield* request(left);
        yield* settle;
        yield* Deferred.succeed(release, undefined);
        yield* settle;
        expect(opened).toStrictEqual([{ ...page, where: "reveal", into: "right" }]);
      }),
  );

  it.effect(
    "asks each source for the Panel that asked and its tabs, and Search asks for none",
    () =>
      Effect.gen(function* () {
        const asked: Array<unknown> = [];
        const { element, request, run } = yield* show({ plugins: [heard(asked)] });
        yield* request(right, { tabs: [page] });
        yield* settle;
        expect(asked).toStrictEqual([["", "right", [page]]]);
        key(element, "Escape");
        dialog(element)?.dispatchEvent(new dom.Event("cancel", { cancelable: true }) as never);
        yield* settle;
        asked.length = 0;
        yield* run("pico/palette-ui/open");
        yield* settle;
        expect(asked).toStrictEqual([["", null, null]]);
      }),
  );

  it.effect(
    "opens what a row picked in the Panel that asked, and what a row of Search picked in no Panel",
    () =>
      Effect.gen(function* () {
        const { element, request, run, opened } = yield* show({ plugins: [heard([])] });
        yield* request(right);
        yield* settle;
        type(element, "launch");
        yield* settle;
        key(element, "Enter");
        yield* settle;
        expect(opened).toStrictEqual([
          { feature: "acme/notes/note", props: { id: "2" }, where: "reveal", into: "right" },
        ]);
        opened.length = 0;
        yield* run("pico/palette-ui/open");
        yield* settle;
        type(element, "launch");
        yield* settle;
        key(element, "Enter");
        yield* settle;
        expect(opened).toStrictEqual([
          { feature: "acme/notes/note", props: { id: "2" }, where: "reveal" },
        ]);
      }),
  );

  it.effect(
    "reveals a picked tab in the Panel that asked whatever its row answers, and Search keeps the row's own where",
    () =>
      Effect.gen(function* () {
        const reusing = sourceOf(
          "acme/notes",
          "notes",
          "Notes",
          {
            search: (query) =>
              Stream.make(
                matchItems(query, [
                  {
                    id: "1",
                    label: "Launch",
                    run: Effect.succeed({ ...page, where: "reuse" as const }),
                  },
                ]),
              ),
          },
          undefined,
          ["sources", "new-tab"],
        );
        const { element, request, run, opened } = yield* show({ plugins: [reusing] });
        yield* request(right);
        yield* settle;
        key(element, "Enter");
        yield* settle;
        expect(opened).toStrictEqual([{ ...page, where: "reveal", into: "right" }]);
        opened.length = 0;
        yield* run("pico/palette-ui/open");
        yield* settle;
        key(element, "Enter");
        yield* settle;
        expect(opened).toStrictEqual([{ ...page, where: "reuse" }]);
      }),
  );

  it.effect(
    "says Go to open tab where a row's tab is open, in any Space, and only in the New tab box",
    () =>
      Effect.gen(function* () {
        const { element, request, run } = yield* show({
          plugins: [heard([])],
          shown: {
            near: [],
            others: [page, { feature: "acme/other/note", props: { id: "2" } }],
          },
        });
        yield* request(left);
        yield* settle;
        expect(
          [...element.querySelectorAll("[role=option]")].map(
            (row) => row.querySelectorAll("span")[1]?.textContent,
          ),
        ).toStrictEqual(["Go to open tab", "website"]);
        yield* request(left);
        yield* settle;
        yield* run("pico/palette-ui/open");
        yield* settle;
        expect(
          [...element.querySelectorAll("[role=option]")]
            .slice(0, 2)
            .map((row) => row.querySelectorAll("span")[1]?.textContent),
        ).toStrictEqual(["harbor", "website"]);
      }),
  );

  it.effect("also says it for a tab open in the current Space", () =>
    Effect.gen(function* () {
      const { element, request } = yield* show({
        plugins: [heard([])],
        shown: { near: [page], others: [] },
      });
      yield* request(left);
      yield* settle;
      expect(
        [...element.querySelectorAll("[role=option]")].map(
          (row) => row.querySelectorAll("span")[1]?.textContent,
        ),
      ).toStrictEqual(["Go to open tab", "website"]);
    }),
  );

  it.effect("centres the box over the Panel that asked, whatever its box is", () =>
    Effect.gen(function* () {
      const { element, request } = yield* show({ plugins: [heard([])] });
      yield* request(left, { at: { left: 300, top: 0, width: 500, height: 400 } });
      yield* settle;
      expect(dialog(element)?.getAttribute("style")).toContain("--over: 550px");
    }),
  );

  it.effect(
    "lists the openers of the + menu first, with a heading for assistive technology only",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        const { element, request } = yield* show({
          plugins: [heard([])],
          openers: [
            {
              plugin: "acme/notes",
              label: "New session",
              run: (panel) => Effect.sync(() => void ran.push(panel)),
            },
          ],
        });
        yield* request(right);
        yield* settle;
        expect(
          shownIn(element).map(({ group, rows }) => [group, rows.map((row) => row.text)]),
        ).toStrictEqual([
          ["New session", ["New session"]],
          ["Notes", ["Fix flaky layout test", "Draft the launch post"]],
        ]);
        const heading = element.querySelector("[role=listbox] > *")?.firstElementChild;
        expect(heading?.className).toMatch(/unseen/u);
        key(element, "Enter");
        yield* settle;
        expect(ran).toStrictEqual(["right"]);
        expect(isOpen(element)).toBe(false);
      }),
  );

  it.effect("lists two openers of one plugin with the same label as two rows", () =>
    Effect.gen(function* () {
      const { element, request } = yield* show({
        plugins: [],
        openers: [
          { plugin: "acme/notes", label: "New note", run: () => Effect.void },
          { plugin: "acme/notes", label: "New note", run: () => Effect.void },
        ],
      });
      yield* request(right);
      yield* settle;
      expect(shownIn(element).map(({ group, rows }) => [group, rows.length])).toStrictEqual([
        ["New session", 2],
      ]);
    }),
  );
});
