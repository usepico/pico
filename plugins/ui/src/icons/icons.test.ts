import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { type Drawing, Icons, Theme, UiPlugin } from "@usepico/ui/client";

type Drawings = typeof Icons.defaults;

const placed = (
  plugin: string,
  handler: (icons: Drawings) => Drawings,
  stage: "init" | "filter" = "filter",
) => ({
  ...Icons.on(stage, handler),
  plugin,
});

const iconsFrom = (handlers: ReadonlyArray<ReturnType<typeof placed>>) =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const runner = yield* Icons.runner.pipe(
      Effect.provideService(UiPlugin.Loaded, {
        changes: Stream.make({ handlers, commands: [], sidebars: [], tabs: [] }),
        openers: Stream.never,
      }),
    );
    const [given] = yield* runner(Stream.make(Icons.defaults)).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return { icons: given, warnings };
  });

const table: Drawing = { paint: "stroke", paths: ["M3 6h18", "M3 12h18", "M3 18h18"] };
const filledFolder: Drawing = {
  paint: "fill",
  viewBox: "0 0 256 256",
  paths: ["M32 48h64l32 32h96v128H32z"],
};

const adding = placed("acme/db-ui", (icons) => ({ ...icons, "acme-db-ui-table": table }), "init");

describe("the icons hook", () => {
  it.effect(
    "is pico/ui/icons and lets a plugin replace any icon with a stroke or a fill drawing and add icons under its own name, and another plugin replace the added one",
    () =>
      Effect.gen(function* () {
        expect(Icons.name).toBe("pico/ui/icons");
        const reskin = placed("acme/db-skin-ui", (icons) => ({
          ...icons,
          folder: filledFolder,
          "acme-db-ui-table": { paint: "stroke", paths: ["M4 4h16v16H4z"] },
        }));
        expect(yield* iconsFrom([adding, reskin])).toStrictEqual({
          icons: {
            ...Icons.defaults,
            folder: filledFolder,
            "acme-db-ui-table": { paint: "stroke", paths: ["M4 4h16v16H4z"] },
          },
          warnings: [],
        });
      }),
  );

  it.effect(
    "skips a handler that adds table, adds another plugin's name, throws or returns a drawing with markup or a fill without a canvas, with a warning each, and keeps the others",
    () =>
      Effect.gen(function* () {
        const bad = (plugin: string, change: (icons: Drawings) => unknown) =>
          placed(plugin, (icons) => change(icons) as Drawings);
        const { icons, warnings } = yield* iconsFrom([
          adding,
          bad("acme/a-ui", (icons) => ({ ...icons, table })),
          bad("acme/b-ui", (icons) => ({ ...icons, "acme-db-ui-chair": table })),
          bad("acme/c-ui", () => {
            throw new Error("boom");
          }),
          bad("acme/d-ui", (icons) => ({
            ...icons,
            plus: { paint: "stroke", paths: ['<path d="M0 0"/>'] },
          })),
          bad("acme/e-ui", (icons) => ({
            ...icons,
            plus: { paint: "fill", paths: ["M0 0h24v24z"] },
          })),
        ]);
        expect(icons).toStrictEqual({ ...Icons.defaults, "acme-db-ui-table": table });
        expect(warnings).toStrictEqual([
          "the pico/ui/icons handler of acme/a-ui failed; the hook goes on without it: it added the icon table, which is outside acme-a-ui-",
          "the pico/ui/icons handler of acme/b-ui failed; the hook goes on without it: it added the icon acme-db-ui-chair, which is outside acme-b-ui-",
          "the pico/ui/icons handler of acme/c-ui failed; the hook goes on without it: it threw Error: boom",
          expect.stringContaining(
            "acme/d-ui failed; the hook goes on without it: it returned a value that does not match",
          ),
          expect.stringContaining(
            "acme/e-ui failed; the hook goes on without it: it returned a value that does not match",
          ),
        ]);
      }),
  );

  it.effect(
    "puts back a default icon that a handler leaves out, so that the next handler sees it and replacing it is not adding it",
    () =>
      Effect.gen(function* () {
        let seen: Drawing | undefined;
        const { icons, warnings } = yield* iconsFrom([
          placed("acme/a-ui", () => ({ plus: table }) as Drawings),
          placed("acme/b-ui", (given) => {
            seen = given.folder;
            return { ...given, folder: filledFolder };
          }),
        ]);
        expect(seen).toStrictEqual(Icons.defaults.folder);
        expect(icons).toStrictEqual({ ...Icons.defaults, plus: table, folder: filledFolder });
        expect(warnings).toStrictEqual([]);
      }),
  );

  it.effect(
    "takes path data that starts with a move and draws, in Lucide's compact forms too, and skips a handler whose path data is empty, only a move, a command without whole groups of numbers, a comma anywhere but singly between two numbers, or holds markup",
    () =>
      Effect.gen(function* () {
        const cases: ReadonlyArray<readonly [string, boolean]> = [
          ["M5 12h14", true],
          ["m5 12 7-7 7 7", true],
          ["M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8", true],
          ["M2 12a1 1 0 0 1 1.5.5", true],
          ["M2 12a1 1 0 01.5.5", true],
          ["M2 12a1 1 0 01.5.5 1 1 0 11-1 1", true],
          ["M0 0L5 5 6 6", true],
          ["M0 0C1 1 2 2 3 3", true],
          ["M0 0C1 1 2 2 3 3 4 4 5 5 6 6", true],
          ["M12 16h.01", true],
          ["M32 48h64l32 32h96v128H32z", true],
          ["M0 0 5 5", true],
          ["M0,0L5,5", true],
          ["M0 , 0 L5 ,5", true],
          ["M0 0L5 5 ", true],
          ["  M0 0L5 5", true],
          ["M10. 8h1", false],
          ["M0 0L5. 5", false],
          ["M0 0h2e", false],
          ["M0 0h2e1", true],
          ["M0 0l.5.5-1.5.5", true],
          ["M0,,0 L10 10", false],
          ["M0,,0L5,,5", false],
          ["M0 0,L5 5", false],
          ["M0 0L5 5,", false],
          ["M0 0L,5 5", false],
          ["M,0 0L5 5", false],
          ["M0 0,,5 5", false],
          ["M", false],
          ["ZZZ", false],
          ["M0 0", false],
          ["M0 0L", false],
          ["M0 0L5", false],
          ["M0 0L5 5 6", false],
          ["M0 0C1 1", false],
          ["M0 0C1 1 2 2 3 3 4", false],
          ["M0 0H", false],
          ["M0 0A1 1 0 2 0 5 5", false],
          ["M0 0A1 1 0 0 0 5", false],
          ["M0 0Q1 1 2", false],
          ["M0 0 5", false],
          ["M0 0Z", false],
          ["L5 5", false],
          ["M5 12h14 x", false],
          ["M5 12h14!", false],
          ['<path d="M0 0h5"/>', false],
        ];
        for (const [data, accepted] of cases) {
          const { icons, warnings } = yield* iconsFrom([
            placed("acme/a-ui", (given) => ({
              ...given,
              plus: { paint: "stroke", paths: [data] },
            })),
          ]);
          expect(icons?.plus, data).toStrictEqual(
            accepted ? { paint: "stroke", paths: [data] } : Icons.defaults.plus,
          );
          expect(warnings, data).toHaveLength(accepted ? 0 : 1);
        }
      }),
  );

  it.effect(
    "takes a fill canvas of four numbers with a positive width and height, whatever its origin, and skips any other",
    () =>
      Effect.gen(function* () {
        const cases: ReadonlyArray<readonly [string, boolean]> = [
          ["0 0 256 256", true],
          ["0 -960 960 960", true],
          ["-1.5 0 0.5 24", true],
          ["0 0 0 24", false],
          ["0 0 0.0 24", false],
          ["0 0 24 -24", false],
          ["0 0 24", false],
          ["0 0 24 24 24", false],
          ["0,0,24,24", false],
          ["0 0 24 24px", false],
        ];
        for (const [viewBox, accepted] of cases) {
          const drawing: Drawing = { paint: "fill", viewBox, paths: ["M0 0h5v5z"] };
          const { icons, warnings } = yield* iconsFrom([
            placed("acme/a-ui", (given) => ({ ...given, plus: drawing })),
          ]);
          expect(icons?.plus, viewBox).toStrictEqual(accepted ? drawing : Icons.defaults.plus);
          expect(warnings, viewBox).toHaveLength(accepted ? 0 : 1);
        }
      }),
  );

  it.effect("accepts the path data of every default icon", () =>
    Effect.gen(function* () {
      const { warnings } = yield* iconsFrom([placed("acme/a-ui", (given) => given)]);
      expect(warnings).toStrictEqual([]);
    }),
  );

  it("draws stop as a filled 11 by 11 square with corner radius 1, so that no place has to paint it", () => {
    expect(Icons.defaults.stop).toStrictEqual({
      paint: "fill",
      viewBox: "0 0 24 24",
      paths: ["M7.5 6.5h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1z"],
    });
  });

  it("has folder among the built-in icons and 1.7 as the default icon-stroke", () => {
    expect(Object.keys(Icons.defaults)).toContain("folder");
    expect(Theme.defaults["icon-stroke"]).toStrictEqual({ light: "1.7", dark: "1.7" });
  });

  it("draws chart-no-axes-column as Lucide's three bars, for the Usage button", () => {
    expect(Icons.defaults["chart-no-axes-column"]).toStrictEqual({
      paint: "stroke",
      paths: ["M5 21v-6", "M12 21V3", "M19 21V9"],
    });
  });

  it("draws arrow-down as Lucide's shaft and head, for the Jump to latest button", () => {
    expect(Icons.defaults["arrow-down"]).toStrictEqual({
      paint: "stroke",
      paths: ["M12 5v14", "m19 12-7 7-7-7"],
    });
  });
});
