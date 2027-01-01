import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import {
  asking,
  failing,
  FirstParty,
  holding,
  picoHomeWith,
  saying,
  scriptOn,
  startDaemon,
} from "../test/pico.ts";
import { pins, rows as stacked, needsYouFirst } from "../test/row-plugins.ts";
import { pointerAway, treeOf } from "../test/session-menus.ts";
import { foldsIn, openerOf, openersIn, rowOf } from "../test/session-tree.ts";
import {
  drawn,
  idle,
  idOf,
  input,
  markOf,
  model,
  openWindow,
  question,
} from "../test/session-folding.ts";
import { newPage, pressNew } from "../test/new-session.ts";
import { boxOf, rowsOf } from "../test/palette-home.ts";
import { type Files, written } from "../test/user-plugins.ts";

const headings = (window: Window) =>
  promise(() =>
    foldsIn(treeOf(window)).evaluateAll((all) =>
      all.map((button) => {
        const copy = button.cloneNode(true) as Element;
        copy.querySelectorAll("[aria-hidden]").forEach((each) => each.remove());
        return copy.textContent ?? "";
      }),
    ),
  );

const choose = (window: Window, label: string) =>
  promise(async () => {
    await treeOf(window).getByRole("button", { name: "Group sessions" }).click();
    await window.page.getByRole("menuitemradio", { name: label, exact: true }).click();
  });

// Eleven sessions in three workspaces: 0 asks, 1 failed, 2 and 3 run, 4 and 5 are unread, the others are quiet.
const world = (plugins: ReadonlyArray<readonly [string, Files]>) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    for (const [name, files] of plugins) yield* written(home.home, name, files);
    yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const send = (session: string, text: string) =>
      script("pico/loop/send", { session, id: input(), text });
    const places = [] as Array<{ id: string; project: string }>;
    for (const name of ["harbor", "quay", "dock"]) {
      const project = `${home.dir}/${name}`;
      yield* makeDirectory(project);
      const { id } = (yield* script("pico/workspaces/create", { name, projects: [project] })) as {
        readonly id: string;
      };
      places.push({ id, project });
    }
    const ids = Array.from({ length: 11 }, (_, n) => idOf(n));
    for (const [n, session] of ids.entries()) {
      const place = places[n % 3] as { id: string; project: string };
      yield* script("pico/loop/create", { id: session, cwd: place.project, model });
      yield* script("pico/workspaces/open", { workspace: place.id, session });
    }
    const said: ReadonlyArray<readonly [number, string]> = [
      [0, asking(question)],
      [1, failing("x")],
      [2, holding("x")],
      [3, holding("x")],
      [4, saying("done")],
      [5, saying("done")],
    ];
    for (const [n, text] of said) yield* send(ids[n] as string, text);
    return { home, ids, send, script };
  });

const settledMarks = (window: Window, ids: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    for (const [n, want] of [
      [0, "needs you"],
      [1, "failed"],
      [2, "running"],
      [3, "running"],
      [4, "unread"],
      [5, "unread"],
    ] as const)
      yield* settled(markOf(window, ids[n] as string), (m) => m === want, "60 seconds");
  });

const newSession = (window: Window) =>
  Effect.gen(function* () {
    yield* pressNew(window);
    yield* promise(() => newPage(window).field.fill("a draft that waits"));
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("Needs you first with marks, in the desktop window", (it) => {
  it.effect(
    "holds the two sessions that wait for the user, keeps the rest in Recent, and lets a failure leave when it is seen and the pointer is away",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* world([]);
        const window = yield* openWindow(home.home, yield* tempDir);
        yield* settledMarks(window, ids);
        yield* choose(window, "Needs you first");
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          headings(window),
          (texts) => texts[0] === "Needs you, 2 sessions",
          "30 seconds",
        );
        yield* newSession(window);
        yield* pointerAway(window, treeOf(window));
        yield* idle(window, 1500);
        yield* settled(
          headings(window),
          (texts) => texts[1] === "Recent, 10 sessions",
          "30 seconds",
        );
        expect(yield* headings(window)).toStrictEqual([
          "Needs you, 2 sessions",
          "Recent, 10 sessions",
        ]);
        const rows = yield* drawn(window);
        expect(new Set(rows.slice(0, 2))).toStrictEqual(new Set([ids[0], ids[1]]));
        expect(ids).not.toContain(rows[2]);
        expect(new Set(rows.slice(3, 7))).toStrictEqual(new Set(ids.slice(2, 6)));
        for (const [n, want] of [
          [2, "running"],
          [4, "unread"],
        ] as const)
          expect(yield* markOf(window, ids[n] as string)).toBe(want);

        // The failure is seen with the pointer on the list: its row stays until the pointer leaves.
        const failed = ids[1] as string;
        yield* promise(() => openerOf(treeOf(window), failed).click());
        yield* settled(markOf(window, failed), (m) => m !== "failed", "60 seconds");
        yield* idle(window, 1500);
        expect((yield* headings(window))[0]).toBe("Needs you, 2 sessions");
        expect(new Set((yield* drawn(window)).slice(0, 2))).toStrictEqual(
          new Set([ids[0], ids[1]]),
        );
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          headings(window),
          (texts) => texts[0] === "Needs you, 1 session",
          "30 seconds",
        );
        expect((yield* drawn(window))[0]).toBe(ids[0]);
        expect(yield* drawn(window)).toContain(failed);
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "keeps the rows and headings 44 px high on a touch screen, and both header buttons in the header with no sideways scroll",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* world([]);
        const window = yield* openWindow(home.home, yield* tempDir);
        yield* settledMarks(window, ids);
        yield* choose(window, "Needs you first");
        yield* pointerAway(window, treeOf(window));
        yield* settled(headings(window), (texts) => texts.length === 2, "30 seconds");
        const { page } = window;
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        yield* promise(() => page.waitForFunction(() => matchMedia("(pointer: coarse)").matches));
        const tree = treeOf(window);
        const heights = (each: Locator) =>
          promise(() =>
            each.evaluateAll((all) => all.map((one) => one.getBoundingClientRect().height)),
          );
        expect(new Set(yield* heights(openersIn(tree)))).toStrictEqual(new Set([44]));
        expect(
          new Set(yield* heights(tree.getByRole("heading", { includeHidden: true }))),
        ).toStrictEqual(new Set([44]));
        const bar = yield* promise(() =>
          tree.locator("header").evaluate((header) => {
            const box = header.getBoundingClientRect();
            return {
              fits: header.scrollWidth <= header.clientWidth,
              buttons: [...header.querySelectorAll("button")].map((button) => {
                const at = button.getBoundingClientRect();
                return {
                  height: at.height,
                  inside: at.left >= box.left && at.right <= box.right,
                };
              }),
            };
          }),
        );
        expect(bar.fits).toBe(true);
        expect(bar.buttons.length).toBeGreaterThanOrEqual(2);
        expect(bar.buttons.map((button) => button.inside)).toStrictEqual([true, true]);
        expect(new Set(bar.buttons.map((button) => button.height)).size).toBe(1);
        const wide = yield* promise(() =>
          tree.evaluate((nav) => nav.scrollWidth > nav.clientWidth),
        );
        expect(wide).toBe(false);
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "draws the example row plugin, a Pinned group and a group of its own in both choices, with every session once",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* world([
          ["rows", stacked("rows")],
          ["pins", pins("pins")],
          ["needs", needsYouFirst("needs")],
        ]);
        const window = yield* openWindow(home.home, yield* tempDir);
        yield* settledMarks(window, ids);
        const everySessionOnce = () =>
          Effect.gen(function* () {
            yield* pointerAway(window, treeOf(window));
            yield* idle(window, 800);
            const list = yield* drawn(window);
            const all = yield* promise(() =>
              treeOf(window)
                .locator("section")
                .evaluateAll((sections) =>
                  sections.map((section) => section.querySelector("h2")?.textContent ?? ""),
                ),
            );
            return { list, all };
          });
        const kinds = (window_: Window) =>
          promise(() => treeOf(window_).locator('[data-line="made"]').count());
        const first = yield* everySessionOnce();
        expect(first.all.some((text) => text.startsWith("Pinned"))).toBe(true);
        expect(first.all.some((text) => text.startsWith("Needs you"))).toBe(true);
        expect(first.list.length).toBeGreaterThan(0);
        expect(yield* kinds(window)).toBe(first.list.length);
        yield* choose(window, "Needs you first");
        yield* settled(
          headings(window),
          (texts) => texts.some((text) => text.startsWith("Recent")),
          "30 seconds",
        );
        const second = yield* everySessionOnce();
        expect(second.all.some((text) => text.startsWith("Pinned"))).toBe(true);
        expect(second.all.some((text) => text.startsWith("Needs you"))).toBe(true);
        expect(new Set(second.list).size).toBe(second.list.length);
        expect(yield* kinds(window)).toBe(second.list.length);
        for (const id of ids.slice(0, 6)) {
          expect(first.list).toContain(id);
          expect(second.list).toContain(id);
        }
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  const rowButton = (window: Window, session: string) => openerOf(treeOf(window), session);
  const overList = (window: Window) =>
    Effect.gen(function* () {
      const [top] = yield* drawn(window);
      yield* promise(() => rowOf(treeOf(window), top ?? "").hover());
    });
  const archiveAndUndo = (window: Window, session: string) =>
    Effect.gen(function* () {
      const row = rowOf(treeOf(window), session);
      yield* promise(async () => {
        await row.hover();
        await row.locator('button[title="Archive"]').click();
        await treeOf(window).getByRole("button", { name: "Undo" }).click();
      });
    });

  it.effect(
    "brings a failed session, and one of Recent, back by Undo into its group at once, with the pointer on the list",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* world([]);
        const window = yield* openWindow(home.home, yield* tempDir);
        yield* settledMarks(window, ids);
        yield* choose(window, "Needs you first");
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          headings(window),
          (texts) => texts[0] === "Needs you, 2 sessions",
          "30 seconds",
        );
        const failed = ids[1] as string;
        yield* overList(window);
        yield* archiveAndUndo(window, failed);
        yield* idle(window, 1500);
        expect((yield* headings(window))[0]).toBe("Needs you, 2 sessions");
        expect(new Set((yield* drawn(window)).slice(0, 2))).toStrictEqual(
          new Set([ids[0], ids[1]]),
        );
        expect(yield* markOf(window, failed)).toBe("failed");
        yield* pointerAway(window, treeOf(window));
        yield* idle(window, 800);
        const before = yield* drawn(window);
        yield* overList(window);
        yield* archiveAndUndo(window, ids[8] as string);
        yield* idle(window, 1500);
        expect(yield* drawn(window)).toStrictEqual(before);
        expect((yield* headings(window)).slice(0, 2)).toStrictEqual([
          "Needs you, 2 sessions",
          "Recent, 9 sessions",
        ]);
        yield* overList(window);
        yield* promise(() => rowButton(window, failed).click());
        yield* idle(window, 1500);
        expect((yield* headings(window))[0]).toBe("Needs you, 2 sessions");
        expect(new Set((yield* drawn(window)).slice(0, 2))).toStrictEqual(
          new Set([ids[0], ids[1]]),
        );
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          headings(window),
          (texts) => texts[0] !== "Needs you, 2 sessions",
          "30 seconds",
        );
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "opens a failed session through Mod+K while the pointer rests on the list: its mark clears, and it leaves Needs you when the pointer leaves",
    () =>
      Effect.gen(function* () {
        const { home, ids, script } = yield* world([]);
        const failed = ids[1] as string;
        yield* script("pico/titles/set", { session: failed, title: "needle" });
        const window = yield* openWindow(home.home, yield* tempDir);
        yield* settledMarks(window, ids);
        yield* choose(window, "Needs you first");
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          headings(window),
          (texts) => texts[0] === "Needs you, 2 sessions",
          "30 seconds",
        );
        yield* overList(window);
        for (let tries = 0; tries < 60; tries++) {
          yield* promise(() => window.page.keyboard.press("ControlOrMeta+k"));
          const opened = yield* promise(() =>
            boxOf(window)
              .waitFor({ timeout: 500 })
              .then(
                () => true,
                () => false,
              ),
          );
          if (opened) break;
        }
        yield* promise(() => window.page.getByRole("combobox", { name: "Search" }).fill("needle"));
        yield* settled(
          rowsOf(window),
          (shown) => shown[0]?.group === "Sessions" && (shown[0]?.rows.length ?? 0) > 0,
        );
        yield* promise(() => window.page.keyboard.press("Enter"));
        yield* settled(markOf(window, failed), (m) => m !== "failed", "60 seconds");
        yield* overList(window);
        yield* idle(window, 1500);
        expect((yield* headings(window))[0]).toBe("Needs you, 2 sessions");
        expect(new Set((yield* drawn(window)).slice(0, 2))).toStrictEqual(
          new Set([ids[0], ids[1]]),
        );
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          headings(window),
          (texts) => texts[0] === "Needs you, 1 session",
          "30 seconds",
        );
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "brings a failed session back with its mark after a switch of the grouping and back",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* world([]);
        const window = yield* openWindow(home.home, yield* tempDir);
        yield* settledMarks(window, ids);
        yield* choose(window, "Needs you first");
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          headings(window),
          (texts) => texts[0] === "Needs you, 2 sessions",
          "30 seconds",
        );
        const failed = ids[1] as string;
        const row = rowOf(treeOf(window), failed);
        yield* promise(async () => {
          await row.hover();
          await row.locator('button[title="Archive"]').click();
        });
        yield* choose(window, "Group by workspace");
        yield* choose(window, "Needs you first");
        yield* promise(() => treeOf(window).getByRole("button", { name: "Undo" }).click());
        yield* idle(window, 1500);
        expect((yield* headings(window))[0]).toBe("Needs you, 2 sessions");
        expect(yield* markOf(window, failed)).toBe("failed");
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "keeps the choices of the grouping menu in every frame in which its popup is still drawn",
    () =>
      Effect.gen(function* () {
        const { home, ids } = yield* world([]);
        const window = yield* openWindow(home.home, yield* tempDir);
        yield* settledMarks(window, ids);
        const frames = yield* promise(async () => {
          await treeOf(window).getByRole("button", { name: "Group sessions" }).click();
          await window.page
            .getByRole("menuitemradio", { name: "Group by workspace", exact: true })
            .waitFor();
          return window.page.evaluate(
            () =>
              new Promise<ReadonlyArray<readonly [number, number]>>((done) => {
                const seen: Array<readonly [number, number]> = [];
                const popup = document.querySelector<HTMLElement>("header [role=menu]");
                const sample = (left: number) => {
                  const box = popup?.getBoundingClientRect();
                  seen.push([
                    box?.height ?? 0,
                    document.querySelectorAll("header [role=menuitemradio]").length,
                  ]);
                  if (left === 0) done(seen);
                  else requestAnimationFrame(() => sample(left - 1));
                };
                document.querySelector<HTMLElement>("header [aria-haspopup=menu]")?.click();
                sample(40);
              }),
          );
        });
        expect(frames.some(([height]) => height > 0)).toBe(true);
        expect(frames.filter(([height, choices]) => height > 0 && choices === 0)).toStrictEqual([]);
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );
});
