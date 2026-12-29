// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { matchItems, PaletteUi } from "@usepico/palette-ui/api";
import * as TestClock from "effect/testing/TestClock";
import { UiPlugin } from "@usepico/ui/client";
import {
  command,
  dom,
  key,
  settle,
  show,
  shownIn,
  sourceOf,
  type,
  warningsInto,
} from "../test/palette.ts";

const open = { feature: "acme/notes/note", where: "reveal" as const };

const notes = (ran: Array<string> = []) =>
  sourceOf("acme/notes", "notes", "Notes", {
    search: (query) =>
      Stream.make(
        matchItems(query, [
          {
            id: "1",
            label: "Fix flaky layout test",
            detail: "harbor",
            run: Effect.sync(() => {
              ran.push("1");
              return { ...open, props: { id: "1" } };
            }),
          },
          {
            id: "2",
            label: "Draft the launch post",
            detail: "website",
            run: Effect.sync(() => {
              ran.push("2");
              return null;
            }),
          },
        ]),
      ),
  });

const tabs = [{ feature: "acme/settings/page", props: {}, title: "Settings" }];

describe("the search box", () => {
  it.effect("opens with groups in the order the hook gives and the first row selected", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({
        plugins: [notes()],
        tabs,
        commands: [
          command("acme/a/go", "Go"),
          command("acme/a/tab-1", "Go to tab"),
          command("acme/a/tab-2", "Go to tab"),
        ],
      });
      expect(element.querySelector("dialog")?.hasAttribute("open")).toBe(false);
      yield* run("pico/palette-ui/open");
      yield* settle;
      expect(element.querySelector("dialog")?.hasAttribute("open")).toBe(true);
      expect([...element.querySelectorAll("kbd")].map((hint) => hint.textContent)).toStrictEqual([
        "key of acme/a/go",
      ]);
      expect(shownIn(element)).toStrictEqual([
        {
          group: "Notes",
          rows: [
            { text: "Fix flaky layout test", selected: true },
            { text: "Draft the launch post", selected: false },
          ],
          lines: [],
        },
        {
          group: "Commands",
          rows: [{ text: "Go", selected: false }],
          lines: [],
        },
        { group: "Pages", rows: [{ text: "Settings", selected: false }], lines: [] },
      ]);
    }),
  );

  it.effect(
    "finds rows by the words typed, and runs the selected one after the box has closed",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        const { element, run, opened } = yield* show({ plugins: [notes(ran)], tabs });
        yield* run("pico/palette-ui/open");
        yield* settle;
        type(element, "layout");
        yield* settle;
        expect(
          shownIn(element).map(({ group, rows }) => [group, rows.map((row) => row.text)]),
        ).toStrictEqual([["Notes", ["Fix flaky layout test"]]]);
        key(element, "Enter");
        yield* settle;
        expect([element.querySelector("dialog")?.hasAttribute("open"), ran, opened]).toStrictEqual([
          false,
          ["1"],
          [{ feature: "acme/notes/note", props: { id: "1" }, where: "reveal" }],
        ]);
      }),
  );

  it.effect(
    "moves through all groups as one list, wraps at both ends, and runs a row that is clicked",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        const { element, run } = yield* show({ plugins: [notes(ran)], tabs });
        yield* run("pico/palette-ui/open");
        yield* settle;
        const selected = () =>
          shownIn(element)
            .flatMap(({ rows }) => rows.filter((row) => row.selected))
            .map((row) => row.text);
        const press = (name: string) => {
          key(element, name);
          return settle;
        };
        expect(selected()).toStrictEqual(["Fix flaky layout test"]);
        yield* press("ArrowDown");
        yield* press("ArrowDown");
        yield* press("ArrowDown");
        expect(selected()).toStrictEqual(["Settings"]);
        yield* press("ArrowDown");
        expect(selected()).toStrictEqual(["Fix flaky layout test"]);
        yield* press("ArrowUp");
        expect(selected()).toStrictEqual(["Settings"]);
        const second = element.querySelectorAll("[role=option]")[1];
        second?.dispatchEvent(
          new dom.MouseEvent("click", { bubbles: true, cancelable: true }) as never,
        );
        yield* settle;
        expect(ran).toStrictEqual(["2"]);
      }),
  );

  it.effect("runs nothing at an Enter that confirms a word of an input method", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      const { element, run } = yield* show({ plugins: [notes(ran)] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      key(element, "Enter", { isComposing: true });
      key(element, "Enter", { keyCode: 229 });
      yield* settle;
      expect([element.querySelector("dialog")?.hasAttribute("open"), ran]).toStrictEqual([
        true,
        [],
      ]);
    }),
  );

  it.effect("never runs a row of an older query, and shows the rows of the present one", () =>
    Effect.gen(function* () {
      const ran: Array<string> = [];
      const { element, run } = yield* show({ plugins: [notes(ran)] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      type(element, "layout");
      yield* settle;
      type(element, "post");
      key(element, "Enter");
      yield* settle;
      expect([ran, element.querySelector("dialog")?.hasAttribute("open")]).toStrictEqual([
        [],
        true,
      ]);
      expect(shownIn(element).map(({ rows }) => rows.map((row) => row.text))).toStrictEqual([
        ["Draft the launch post"],
      ]);
      key(element, "Enter");
      yield* settle;
      expect(ran).toStrictEqual(["2"]);
    }),
  );

  it.effect(
    "keeps the selection on its row when a slower group arrives above it, once the user has moved",
    () =>
      Effect.gen(function* () {
        const slow = sourceOf("acme/slow", "slow", "Slow", {
          search: () =>
            Stream.fromEffect(
              Effect.as(Effect.sleep("300 millis"), [
                { id: "s", label: "Slow row", run: Effect.succeed(null) },
              ]),
            ),
        });
        const { element, run } = yield* show({ plugins: [slow, notes()] });
        yield* run("pico/palette-ui/open");
        yield* settle;
        const selected = () =>
          shownIn(element)
            .flatMap(({ rows }) => rows.filter((row) => row.selected))
            .map((row) => row.text);
        expect(selected()).toStrictEqual(["Fix flaky layout test"]);
        key(element, "ArrowDown");
        yield* settle;
        expect(selected()).toStrictEqual(["Draft the launch post"]);
        yield* TestClock.adjust("400 millis");
        yield* settle;
        expect(shownIn(element)[0]?.group).toBe("Slow");
        expect(selected()).toStrictEqual(["Draft the launch post"]);
      }),
  );

  it.effect(
    "selects the first row again when a slower group arrives above before the user has moved",
    () =>
      Effect.gen(function* () {
        const slow = sourceOf("acme/slow", "slow", "Slow", {
          search: () =>
            Stream.fromEffect(
              Effect.as(Effect.sleep("300 millis"), [
                { id: "s", label: "Slow row", run: Effect.succeed(null) },
              ]),
            ),
        });
        const { element, run } = yield* show({ plugins: [slow, notes()] });
        yield* run("pico/palette-ui/open");
        yield* settle;
        yield* TestClock.adjust("400 millis");
        yield* settle;
        expect(
          shownIn(element)
            .flatMap(({ rows }) => rows.filter((row) => row.selected))
            .map((row) => row.text),
        ).toStrictEqual(["Slow row"]);
      }),
  );

  it.effect(
    "shows a loading line for a group that has not answered after 200 ms, and its rows when it does",
    () =>
      Effect.gen(function* () {
        const slow = sourceOf("acme/slow", "slow", "Slow", {
          search: () =>
            Stream.fromEffect(
              Effect.as(Effect.sleep("1 second"), [
                { id: "s", label: "Slow row", run: Effect.succeed(null) },
              ]),
            ),
        });
        const { element, run } = yield* show({ plugins: [slow] });
        yield* run("pico/palette-ui/open");
        yield* settle;
        expect(shownIn(element).map(({ group }) => group)).toStrictEqual(["Commands"]);
        yield* TestClock.adjust("300 millis");
        yield* settle;
        expect(shownIn(element)[0]).toStrictEqual({ group: "Slow", rows: [], lines: ["Loading…"] });
        yield* TestClock.adjust("1 second");
        yield* settle;
        expect(shownIn(element)[0]?.rows.map((row) => row.text)).toStrictEqual(["Slow row"]);
      }),
  );

  it.effect(
    "keeps the rows a group had until it answers the present query, for 200 ms, and then says it is loading",
    () =>
      Effect.gen(function* () {
        const ran: Array<string> = [];
        const slow = sourceOf("acme/slow", "slow", "Slow", {
          search: (query) =>
            query === ""
              ? Stream.make([
                  {
                    id: "s",
                    label: "Slow row",
                    run: Effect.sync(() => void ran.push("s")).pipe(Effect.as(null)),
                  },
                ])
              : Stream.fromEffect(
                  Effect.as(Effect.sleep("1 second"), [
                    { id: "t", label: "Slow answer", run: Effect.succeed(null) },
                  ]),
                ),
        });
        const { element, run } = yield* show({ plugins: [slow] });
        yield* run("pico/palette-ui/open");
        yield* settle;
        const slowGroup = () => shownIn(element).find(({ group }) => group === "Slow");
        const drawn = () =>
          [...element.querySelectorAll("[aria-hidden=true] > div")].map((row) => row.textContent);
        expect(slowGroup()?.rows.map((row) => row.text)).toStrictEqual(["Slow row"]);
        type(element, "g");
        yield* Effect.yieldNow;
        yield* TestClock.adjust("20 millis");
        expect(drawn()).toContain("Slow row");
        expect(slowGroup()?.rows).toStrictEqual([]);
        key(element, "ArrowDown");
        yield* Effect.yieldNow;
        const active = element.querySelector("input")?.getAttribute("aria-activedescendant");
        expect(
          active === null || [...element.querySelectorAll("[id]")].some(({ id }) => id === active),
        ).toBe(true);
        key(element, "Enter");
        yield* settle;
        expect(ran).toStrictEqual([]);
        yield* TestClock.adjust("250 millis");
        yield* settle;
        expect(drawn()).toStrictEqual([]);
        expect(slowGroup()?.lines).toStrictEqual(["Loading…"]);
        yield* TestClock.adjust("1 second");
        yield* settle;
        expect(slowGroup()?.rows.map((row) => row.text)).toStrictEqual(["Slow answer"]);
      }),
  );

  it.effect("draws the first held row with the look of a highlight while no row is live", () =>
    Effect.gen(function* () {
      const slow = sourceOf("acme/slow", "slow", "Slow", {
        search: (query) =>
          query === ""
            ? Stream.make([
                { id: "a", label: "First held", run: Effect.succeed(null) },
                { id: "b", label: "Second held", run: Effect.succeed(null) },
              ])
            : Stream.never,
      });
      const { element, run } = yield* show({ plugins: [slow] });
      yield* run("pico/palette-ui/open");
      yield* settle;
      type(element, "zzz");
      yield* Effect.yieldNow;
      yield* TestClock.adjust("20 millis");
      const rows = [...element.querySelectorAll("[aria-hidden=true] > div:not(:first-child)")];
      expect(rows.length).toBeGreaterThan(2);
      expect(
        rows.flatMap((row, at) => (row.hasAttribute("data-highlighted") ? [at] : [])),
      ).toStrictEqual([0]);
    }),
  );

  it.effect(
    "swaps every group that answers at once to the present query together, and selects its first row",
    () =>
      Effect.gen(function* () {
        const { element, run } = yield* show({ plugins: [notes()], tabs });
        yield* run("pico/palette-ui/open");
        yield* settle;
        key(element, "ArrowDown");
        yield* settle;
        const rowsNow = () =>
          [...element.querySelectorAll("[role=listbox] > *")].flatMap((group) =>
            [...group.children]
              .slice(1)
              .map(
                (row) =>
                  `${group.firstElementChild?.textContent}: ${row.querySelector("span")?.textContent}${
                    row.hasAttribute("data-highlighted") ? " *" : ""
                  }`,
              ),
          );
        const seen = new Set<string>();
        type(element, "l");
        for (let step = 0; step < 30; step++) {
          yield* Effect.yieldNow;
          yield* TestClock.adjust("1 millis");
          seen.add(rowsNow().join("\n"));
        }
        expect([...seen].at(-1)).toBe(
          ["Notes: Fix flaky layout test *", "Notes: Draft the launch post"].join("\n"),
        );
        expect(seen.size).toBeLessThanOrEqual(2);
        expect([...seen].every((frame) => frame !== "")).toBe(true);
      }),
  );

  it.effect("says so in one line when nothing matches", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({ plugins: [notes()], tabs });
      yield* run("pico/palette-ui/open");
      yield* settle;
      type(element, "zzz");
      yield* settle;
      expect(
        [...element.querySelectorAll("[role=status]")].map((line) => line.textContent),
      ).toContain("No matching results.");
      expect(element.querySelectorAll("[role=option]").length).toBe(0);
    }),
  );

  it.effect("opens a page where it is shown, and tells why a command could not act", () =>
    Effect.gen(function* () {
      const { element, run, opened } = yield* show({
        tabs,
        commands: [
          command(
            "acme/a/fail",
            "Start it",
            Effect.fail(new UiPlugin.CommandFailed({ message: "Open an automation to start it." })),
          ),
        ],
      });
      yield* run("pico/palette-ui/open");
      yield* settle;
      type(element, "settings");
      yield* settle;
      key(element, "Enter");
      yield* settle;
      expect(opened).toStrictEqual([{ feature: "acme/settings/page", props: {}, where: "reveal" }]);
      yield* run("pico/palette-ui/open");
      yield* settle;
      type(element, "start it");
      yield* settle;
      key(element, "Enter");
      yield* settle;
      expect(element.querySelector("[role=alert]")?.textContent).toBe(
        "Open an automation to start it.",
      );
      yield* TestClock.adjust("2 seconds");
      expect(element.querySelector("[role=alert]")?.textContent).toBe(
        "Open an automation to start it.",
      );
      yield* TestClock.adjust("2 seconds");
      yield* settle;
      expect(element.querySelector("[role=alert]")?.textContent).toBe("");
    }),
  );
});

describe("a source that does not work", () => {
  const broken = (name: string, search: Parameters<typeof sourceOf>[3]["search"]) =>
    sourceOf(`acme/${name}`, name, `Broken ${name}`, { search });
  const bad = (id: string, label: string) => ({ id, label, run: Effect.succeed(null) });

  it.effect(
    "has a group that says so or none, while every other group works, and a warning names its plugin",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const { element, run } = yield* show({
          plugins: [
            notes(),
            broken("throws", () => {
              throw new Error("boom");
            }),
            broken("fails", () =>
              Stream.fail(new UiPlugin.CommandFailed({ message: "The notes are locked." })),
            ),
            broken("dies", () => Stream.die("oops")),
            broken("ends", () => Stream.empty),
            broken("malformed", () =>
              Stream.make([{ id: "m", label: 3 as never, run: Effect.succeed(null) }]),
            ),
            broken("repeats", () => Stream.make([bad("r", "First"), bad("r", "Second")])),
            broken("marked", () =>
              Stream.make([{ ...bad("k", "Short"), marks: [[2, 99]] as never }]),
            ),
          ],
        }).pipe(Effect.provide(warningsInto(warnings)));
        yield* run("pico/palette-ui/open");
        yield* settle;
        const groups = shownIn(element);
        expect(groups.find(({ group }) => group === "Notes")?.rows.length).toBe(2);
        expect(groups.find(({ group }) => group === "Commands")?.rows.length).toBeGreaterThan(0);
        expect(
          groups.find(({ group }) => group === "Broken repeats")?.rows.map((row) => row.text),
        ).toStrictEqual(["First"]);
        expect(groups.find(({ group }) => group === "Broken ends")).toBeUndefined();
        expect(
          groups
            .filter(({ lines }) => lines.length > 0)
            .map(({ group, lines }) => [group, lines[0]]),
        ).toStrictEqual([
          ["Broken throws", "Broken throws could not be searched."],
          ["Broken marked", "Broken marked could not be searched."],
          ["Broken malformed", "Broken malformed could not be searched."],
          ["Broken fails", "The notes are locked."],
          ["Broken dies", "Broken dies could not be searched."],
        ]);
        expect(warnings.map((line) => line.split(":")[0]).toSorted()).toStrictEqual([
          "acme/dies",
          "acme/ends",
          "acme/malformed",
          "acme/marked",
          "acme/repeats",
          "acme/throws",
        ]);
      }),
  );

  it.effect("shows a loading line for a source that never answers, and runs the rest", () =>
    Effect.gen(function* () {
      const { element, run } = yield* show({
        plugins: [
          sourceOf("acme/never", "never", "Never", { search: () => Stream.never }),
          notes(),
        ],
      });
      yield* run("pico/palette-ui/open");
      yield* TestClock.adjust("300 millis");
      yield* settle;
      expect(shownIn(element).map(({ group, lines }) => [group, lines])).toStrictEqual([
        ["Notes", []],
        ["Never", ["Loading…"]],
        ["Commands", []],
      ]);
    }),
  );
});

describe("a source that sends what is not an item", () => {
  it.effect("shows its line and a warning that names its plugin, whatever the item holds", () =>
    Effect.gen(function* () {
      const warnings: Array<string> = [];
      const sends = (name: string, items: ReadonlyArray<unknown>) =>
        sourceOf(`acme/${name}`, name, `Sends ${name}`, {
          search: () => Stream.make(items as never),
        });
      const { element, run } = yield* show({
        plugins: [
          sends("number", [{ id: "n", label: "Run is a number", run: 42 }]),
          sends("nothing", [null]),
          sends("text", ["row"]),
          notes(),
        ],
      }).pipe(Effect.provide(warningsInto(warnings)));
      yield* run("pico/palette-ui/open");
      yield* settle;
      expect(
        shownIn(element)
          .filter(({ lines }) => lines.length > 0)
          .map(({ group, lines }) => [group, lines[0]])
          .toSorted((a, b) => String(a[0]).localeCompare(String(b[0]))),
      ).toStrictEqual([
        ["Sends nothing", "Sends nothing could not be searched."],
        ["Sends number", "Sends number could not be searched."],
        ["Sends text", "Sends text could not be searched."],
      ]);
      expect(warnings.map((line) => line.split(" sent ")[0]).toSorted()).toStrictEqual([
        "acme/nothing: acme/nothing/nothing",
        "acme/number: acme/number/number",
        "acme/text: acme/text/text",
      ]);
    }),
  );
});

describe("a source that does not answer", () => {
  it.effect(
    "is warned about once, by its plugin, after ten seconds, and keeps its loading line",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const { element, run } = yield* show({
          plugins: [sourceOf("acme/never", "never", "Never", { search: () => Stream.never })],
        }).pipe(Effect.provide(warningsInto(warnings)));
        yield* run("pico/palette-ui/open");
        yield* settle;
        yield* TestClock.adjust("9 seconds");
        yield* settle;
        expect(warnings).toStrictEqual([]);
        yield* TestClock.adjust("2 seconds");
        yield* settle;
        expect(warnings).toStrictEqual([
          "acme/never: acme/never/never has not answered after 10 seconds",
        ]);
        type(element, "a");
        yield* TestClock.adjust("20 seconds");
        yield* settle;
        expect(warnings.length).toBe(1);
        expect(shownIn(element).find(({ group }) => group === "Never")?.lines).toStrictEqual([
          "Loading…",
        ]);
      }),
  );
});

describe("a group no plugin provides", () => {
  it.effect("shows nothing and is reported once as a warning", () =>
    Effect.gen(function* () {
      const warnings: Array<string> = [];
      const ghost = UiPlugin.define(UiPlugin.api("acme/ghost", {}), {
        hooks: [
          PaletteUi.hooks.sources.on("extend", (all) => [
            { type: ActionName.make("acme/ghost/things"), title: "Things" },
            ...all,
          ]),
        ],
      });
      const { element, run } = yield* show({ plugins: [ghost] }).pipe(
        Effect.provide(warningsInto(warnings)),
      );
      yield* run("pico/palette-ui/open");
      yield* TestClock.adjust("300 millis");
      yield* settle;
      expect(shownIn(element).map(({ group }) => group)).toStrictEqual(["Commands"]);
      expect(warnings).toStrictEqual([
        "acme/ghost/things is listed as a search group, but no plugin provides it",
      ]);
    }),
  );
});
