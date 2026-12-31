import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { BuiltApp, quit } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import {
  attic,
  cache,
  drawnFrames,
  homeWithNoWorkspace,
  openedOn,
  settledGroups,
  tide,
} from "../test/no-workspace.ts";
import { boxOf, rowsOf } from "../test/palette-home.ts";
import { asking, FirstParty, replyTo } from "../test/pico.ts";
import { question } from "../test/session-folding.ts";
import { pointerAway, treeOf } from "../test/session-menus.ts";
import { choose, pickFromMenu, sections, sessionsPinned } from "../test/session-pins.ts";

const harborSessions = [
  "01KDVDNA006WS0A7AS7VS1T4S1",
  "01KDVDNA006WS0A7AS7VS1T4S2",
  "01KDVDNA006WS0A7AS7VS1T4S3",
];

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("sessions in no workspace, in the desktop window", (it) => {
  it.effect(
    "list under No workspace above harbor, move to Pinned, leave and return with Archive and Undo, take a message, and show in Needs you first with no group of their own",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* homeWithNoWorkspace;
        const window = yield* openedOn(home.home);
        yield* settledGroups(window, ["No workspace", "harbor"]);
        const first = yield* sections(window);
        expect(first[0]?.rows).toStrictEqual([tide[0], cache[0]]);
        expect(first[1]?.rows.toSorted()).toStrictEqual(harborSessions);
        expect(first.flatMap(({ rows }) => rows)).not.toContain(attic[0]);

        yield* pickFromMenu(window, cache[0], "Pin");
        yield* sessionsPinned(window, [cache[0]]);
        yield* settledGroups(window, ["Pinned", "No workspace", "harbor"]);
        yield* pickFromMenu(window, cache[0], "Unpin");
        yield* settledGroups(window, ["No workspace", "harbor"]);

        yield* pickFromMenu(window, cache[0], "Archive");
        yield* settled(
          sections(window),
          (now) => !now.flatMap(({ rows }) => rows).includes(cache[0]),
        );
        yield* promise(() => window.page.getByRole("button", { name: "Undo" }).click());
        yield* settled(
          sections(window),
          (now) => now[0]?.rows.join() === [tide[0], cache[0]].join(),
        );

        yield* promise(() => window.page.getByText(cache[1], { exact: true }).first().click());
        const field = window.page
          .locator(`section[aria-label="Session ${cache[0]}"]`)
          .getByRole("textbox", { name: "Message" });
        yield* promise(() => field.waitFor());
        yield* promise(() => field.fill("hello from no workspace"));
        yield* promise(() => window.page.keyboard.press("Enter"));
        yield* promise(() =>
          window.page
            .locator(`section[aria-label="Session ${cache[0]}"]`)
            .getByText(replyTo("hello from no workspace"))
            .waitFor(),
        );
        yield* pointerAway(window, treeOf(window));
        yield* settled(
          sections(window),
          (now) => now[0]?.rows.join() === [cache[0], tide[0]].join(),
          "30 seconds",
        );

        yield* choose(window, "Needs you first");
        yield* pointerAway(window, treeOf(window));
        yield* settledGroups(window, ["Recent"]);
        yield* send(cache[0], asking(question));
        yield* settledGroups(window, ["Needs you", "Recent"]);
        const needing = yield* sections(window);
        expect(needing[0]?.rows).toStrictEqual([cache[0]]);
        expect(needing.map(({ title }) => title)).not.toContain("No workspace");
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "are in the search box with No workspace beside them, and are not drawn under it for a session of harbor while it is archived and comes back, nor for a child or a new session of harbor",
    () =>
      Effect.gen(function* () {
        const { home, script, workspace } = yield* homeWithNoWorkspace;
        const window = yield* openedOn(home.home, true);
        yield* settledGroups(window, ["No workspace", "harbor"]);

        yield* promise(() => window.page.keyboard.press("ControlOrMeta+k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* promise(() => window.page.keyboard.type("cache"));
        const rows = yield* settled(rowsOf(window), (groups) =>
          groups.some(({ group }) => group === "Sessions"),
        );
        const texts = rows.flatMap(({ rows: each }) => each.map(({ text }) => text));
        expect(texts.filter((text) => text.includes(cache[1]))).toStrictEqual([
          expect.stringContaining("No workspace"),
        ]);
        expect(texts.filter((text) => text.includes(attic[1]))).toStrictEqual([]);
        yield* promise(() => window.page.keyboard.press("Escape"));

        const model = { provider: "anthropic", model: "claude-fable-5" };
        yield* script("pico/workspaces/patch", { id: workspace ?? "", archived: true });
        yield* settledGroups(window, ["No workspace"]);
        yield* script("pico/workspaces/patch", { id: workspace ?? "", archived: false });
        yield* settledGroups(window, ["No workspace", "harbor"]);
        const fresh = "01KDVDNA006WS0A7AS7VS1T4N4";
        yield* script("pico/loop/create", { id: fresh, cwd: home.dir, model });
        yield* script("pico/workspaces/open", { workspace: workspace ?? "", session: fresh });
        yield* script("pico/titles/set", { session: fresh, title: "Fresh harbor session" });
        const child = "01KDVDNA006WS0A7AS7VS1T4N5";
        yield* script("pico/sessions/spawn", {
          prompt: "look into the cache",
          cwd: home.dir,
          session: cache[0],
          id: child,
        });
        yield* settled(
          sections(window),
          (now) => now.flatMap(({ rows }) => rows).includes(fresh),
          "30 seconds",
        );
        yield* promise(() => window.page.waitForTimeout(2500));

        const frames = yield* drawnFrames(window);
        expect(frames.length).toBeGreaterThan(0);
        const places = frames.flatMap((groups) =>
          groups.flatMap(([title, ...rows]) => rows.map((row) => `${title}/${row}`)),
        );
        expect(places.filter((place) => place.startsWith("No workspace/")).toSorted()).not.toEqual(
          expect.arrayContaining([`No workspace/${fresh}`]),
        );
        for (const id of [...harborSessions, fresh, child, attic[0]])
          expect(places).not.toContain(`No workspace/${id}`);
        expect(places.some((place) => place.endsWith(`/${child}`))).toBe(false);
        expect(places.some((place) => place.endsWith(`/${attic[0]}`))).toBe(false);
        yield* quit(window);
      }).pipe(Effect.scoped),
    600_000,
  );
});
