import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import {
  attic,
  child,
  homeWithArchived,
  orphan,
  review,
  second,
  warm,
} from "../test/archived-home.ts";
import { mod, press } from "../test/keys-home.ts";
import {
  launch,
  pickSidebar,
  promise,
  resizedTo,
  sessionRow,
  settled,
} from "../test/layout-window.ts";
import { boxOf, launchWithBox, rowsOf } from "../test/palette-home.ts";
import { FirstParty, scriptOn, startDaemon } from "../test/pico.ts";
import { statesOf, treeOf } from "../test/session-menus.ts";
import { rowOf } from "../test/session-tree.ts";
import { typeInBox } from "../test/history-home.ts";

// The rows of the box once three reads, 100 ms apart, agree.
const stableRows = (window: Window) =>
  Effect.gen(function* () {
    let last = "";
    let same = 0;
    let shown = yield* rowsOf(window);
    for (let tries = 0; tries < 100 && same < 3; tries++) {
      yield* Effect.sleep("100 millis");
      shown = yield* rowsOf(window);
      const now = shown
        .map(({ group, rows }) => `${group}:${rows.map(({ text }) => text).join("|")}`)
        .join(";");
      same = now === last ? same + 1 : 0;
      last = now;
    }
    expect(same, "the rows of the box kept changing").toBe(3);
    return shown;
  });

const search = (window: Window, query: string) =>
  Effect.gen(function* () {
    yield* press(window, mod("k"));
    yield* promise(() => boxOf(window).waitFor());
    yield* typeInBox(window, query);
    const shown = yield* stableRows(window);
    yield* promise(() => window.page.keyboard.press("Escape"));
    yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
    return shown;
  });

const group = (shown: Effect.Success<ReturnType<typeof rowsOf>>, name: string) =>
  shown.find((each) => each.group === name)?.rows.map(({ text }) => text) ?? [];

const section = ({ page }: Window, id: string) =>
  page.locator(`section[aria-label="Session ${id}"]`);
const notice = (window: Window, id: string) =>
  section(window, id).locator("section[aria-label='Archived session']");

const openFromBox = (window: Window, query: string, words: string) =>
  Effect.gen(function* () {
    yield* press(window, mod("k"));
    yield* promise(() => boxOf(window).waitFor());
    yield* typeInBox(window, query);
    yield* promise(() =>
      boxOf(window)
        .getByRole("group", { name: "Sessions", exact: true })
        .getByRole("option")
        .filter({ hasText: words })
        .click(),
    );
  });

const fieldFocused = (window: Window, id: string) =>
  promise(() =>
    window.page.evaluate(
      (session) =>
        document.activeElement?.matches("[data-message-field]") === true &&
        document.activeElement.closest(`section[aria-label="Session ${session}"]`) !== null,
      id,
    ),
  );

// Records whether a notice was ever put in the page from now on, even for one frame.
const watchNotice = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const held = globalThis as unknown as { noticeSeen?: boolean };
      held.noticeSeen = false;
      new MutationObserver(() => {
        if (document.querySelector("section[aria-label='Archived session']"))
          held.noticeSeen = true;
      }).observe(document, { subtree: true, childList: true });
    }),
  );

const noticeSeen = ({ page }: Window) =>
  promise(() => page.evaluate(() => (globalThis as unknown as { noticeSeen: boolean }).noticeSeen));

const field = (window: Window, id: string) =>
  section(window, id).getByRole("textbox", { name: "Message" });

const unarchiveButton = (window: Window, id: string) =>
  notice(window, id).getByRole("button", { name: "Unarchive" });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("an archived session in the desktop window", (it) => {
  it.effect(
    "is found by title after the others, opens with a notice above the message field without unarchiving, and Unarchive by keyboard removes the notice and lists it in the sidebar",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithArchived;
        const window = yield* launchWithBox(home.home, yield* tempDir);
        yield* pickSidebar(window, "Sessions");
        yield* promise(() => sessionRow(window, warm[0]).waitFor());

        const none = yield* search(window, "");
        expect(none.flatMap(({ rows }) => rows.map(({ text }) => text)).join("|")).not.toContain(
          "Archived",
        );
        const word = yield* search(window, "archived");
        expect(group(word, "Sessions")).toStrictEqual([]);
        const found = group(yield* search(window, "cache"), "Sessions");
        expect(found).toHaveLength(5);
        expect(found[0]).toContain(warm[1]);
        expect(found[0]).not.toContain("Archived");
        for (const [, title] of [review, second, attic, orphan])
          expect(found.some((text) => text.includes(title) && text.includes("Archived"))).toBe(
            true,
          );
        expect(found.some((text) => text.includes("No workspace · Archived"))).toBe(true);
        expect(found.some((text) => text.includes("attic · Archived"))).toBe(true);
        expect(found.some((text) => text.includes(child[1]))).toBe(false);
        const messages = group(yield* search(window, "drop entries"), "Messages");
        expect(messages.some((text) => text.includes(`${review[1]} · Archived`))).toBe(true);

        yield* openFromBox(window, "cache", review[1]);
        yield* promise(() => notice(window, review[0]).waitFor());
        expect(yield* promise(() => notice(window, review[0]).innerText())).toContain(
          "Archived. Sending a message unarchives it.",
        );
        yield* promise(() =>
          section(window, review[0]).getByRole("textbox", { name: "Message" }).waitFor(),
        );
        expect((yield* statesOf(home.home))[review[0]]?.archived).toBe(true);
        expect(yield* promise(() => sessionRow(window, review[0]).count())).toBe(0);

        yield* promise(() =>
          notice(window, review[0]).getByRole("button", { name: "Unarchive" }).focus(),
        );
        yield* press(window, "Enter");
        yield* promise(() => notice(window, review[0]).waitFor({ state: "hidden" }));
        yield* settled(fieldFocused(window, review[0]), (focused) => focused);
        expect((yield* statesOf(home.home))[review[0]]?.archived).toBe(false);
        yield* promise(() => sessionRow(window, review[0]).waitFor());
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows no notice for a session that is not archived, not for a frame while it opens, shows one at once when the sidebar archives it, removes it with Undo, and unarchives with a sent message",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithArchived;
        const window = yield* launchWithBox(home.home, yield* tempDir);
        yield* pickSidebar(window, "Sessions");
        yield* watchNotice(window);
        yield* promise(() => sessionRow(window, warm[0]).click());
        yield* promise(() => field(window, warm[0]).waitFor());
        yield* settled(statesOf(home.home), (all) => all[warm[0]]?.archived === false);
        expect(yield* noticeSeen(window)).toBe(false);

        const row = rowOf(treeOf(window), warm[0]);
        yield* promise(async () => {
          await row.hover();
          await row.getByRole("button", { name: /^Archive/u }).click();
        });
        yield* promise(() => notice(window, warm[0]).waitFor());
        expect((yield* statesOf(home.home))[warm[0]]?.archived).toBe(true);
        yield* promise(() => treeOf(window).getByRole("button", { name: "Undo" }).click());
        yield* promise(() => notice(window, warm[0]).waitFor({ state: "hidden" }));
        expect((yield* statesOf(home.home))[warm[0]]?.archived).toBe(false);

        yield* script("pico/loop/archive", { session: warm[0], archived: true });
        yield* promise(() => notice(window, warm[0]).waitFor());
        yield* script("pico/loop/archive", { session: warm[0], archived: false });
        yield* promise(() => notice(window, warm[0]).waitFor({ state: "hidden" }));

        yield* openFromBox(window, "cache", second[1]);
        yield* promise(() => notice(window, second[0]).waitFor());
        yield* promise(() => field(window, second[0]).click());
        yield* promise(() => field(window, second[0]).fill("hello"));
        yield* press(window, "Enter");
        yield* promise(() => notice(window, second[0]).waitFor({ state: "hidden" }));
        expect((yield* statesOf(home.home))[second[0]]?.archived).toBe(false);
        yield* promise(() => sessionRow(window, second[0]).waitFor());
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens a session in no workspace, and Unarchive with a mouse click removes the notice and lists the session again",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithArchived;
        const window = yield* launchWithBox(home.home, yield* tempDir);
        yield* pickSidebar(window, "Sessions");
        yield* openFromBox(window, "cache", "No workspace · Archived");
        yield* promise(() => notice(window, orphan[0]).waitFor());
        yield* promise(() => field(window, orphan[0]).waitFor());
        expect((yield* statesOf(home.home))[orphan[0]]?.archived).toBe(true);

        yield* openFromBox(window, "cache", second[1]);
        yield* promise(() => notice(window, second[0]).waitFor());
        expect(yield* promise(() => sessionRow(window, second[0]).count())).toBe(0);
        yield* promise(() => unarchiveButton(window, second[0]).click());
        yield* promise(() => notice(window, second[0]).waitFor({ state: "hidden" }));
        expect((yield* statesOf(home.home))[second[0]]?.archived).toBe(false);
        yield* promise(() => sessionRow(window, second[0]).waitFor());
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps the archived rows in the box while the next letters are typed",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithArchived;
        const window = yield* launchWithBox(home.home, yield* tempDir);
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* typeInBox(window, "c");
        yield* settled(
          Effect.map(rowsOf(window), (shown) =>
            group(shown, "Sessions").some((text) => text.includes("Archived")),
          ),
          Boolean,
        );
        yield* promise(() =>
          window.page.evaluate(() => {
            const held = globalThis as unknown as { counts: Array<[number, number]> };
            held.counts = [];
            const sessions = () =>
              [...document.querySelectorAll("[role=listbox] > *")]
                .filter((each) => each.firstElementChild?.textContent === "Sessions")
                .flatMap((each) => [...each.querySelectorAll("[role=option]")]);
            new MutationObserver(() => {
              const rows = sessions();
              const archived = rows.filter((row) => row.textContent?.includes("· Archived"));
              held.counts.push([archived.length, rows.length - archived.length]);
            }).observe(document, { subtree: true, childList: true, characterData: true });
          }),
        );
        for (const query of ["ca", "cac", "cach", "cache"]) {
          yield* typeInBox(window, query);
          yield* stableRows(window);
        }
        const counts = yield* promise(() =>
          window.page.evaluate(
            () => (globalThis as unknown as { counts: Array<[number, number]> }).counts,
          ),
        );
        expect(counts.length).toBeGreaterThan(3);
        expect(counts.filter(([archived, plain]) => plain > 0 && archived < 4)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens a session of an archived workspace, and the notice does not overflow at a width of 390 px",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithArchived;
        const window = yield* launchWithBox(home.home, yield* tempDir);
        yield* openFromBox(window, "cache", "attic · Archived");
        yield* promise(() => notice(window, attic[0]).waitFor());
        yield* resizedTo(window, 390, 800);
        const measure = () =>
          promise(() =>
            notice(window, attic[0]).evaluate((element) => ({
              scroll: element.scrollWidth,
              client: element.clientWidth,
              right: element.getBoundingClientRect().right,
              width: innerWidth,
            })),
          );
        const box = yield* settled(measure(), (now) => now.right <= now.width && now.width === 390);
        expect(box.scroll).toBeLessThanOrEqual(box.client);
        expect(box.right).toBeLessThanOrEqual(box.width);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps the notice while pico is away, says pico is not connected and changes nothing at Unarchive, in the window that was open and in one started while pico is away, and shows no notice for a session unarchived while the window was closed",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* homeWithArchived;
        const userData = yield* tempDir;
        const alert = (window: Window) => notice(window, review[0]).getByRole("alert");
        const pressWhileAway = (window: Window) =>
          Effect.gen(function* () {
            yield* promise(() => unarchiveButton(window, review[0]).click());
            yield* promise(() => alert(window).waitFor());
            expect(yield* promise(() => alert(window).innerText())).toContain(
              "pico is not connected.",
            );
            expect(yield* promise(() => notice(window, review[0]).count())).toBe(1);
          });

        const first = yield* launchWithBox(home.home, userData);
        yield* openFromBox(first, "cache", review[1]);
        yield* promise(() => notice(first, review[0]).waitFor());
        // The window saves what its queries hold a second after they came.
        yield* Effect.sleep("1500 millis");
        yield* daemon.stop;
        yield* pressWhileAway(first);
        const back = yield* startDaemon(home);
        expect((yield* statesOf(home.home))[review[0]]?.archived).toBe(true);
        yield* promise(() => notice(first, review[0]).waitFor());
        yield* Effect.sleep("1500 millis");
        yield* quit(first);
        yield* back.stop;

        const away = yield* launch(home.home, userData);
        yield* promise(() => notice(away, review[0]).waitFor({ timeout: 15_000 }));
        yield* pressWhileAway(away);
        yield* quit(away);
        const again = yield* startDaemon(home);
        expect((yield* statesOf(home.home))[review[0]]?.archived).toBe(true);
        yield* again.stop;

        const last = yield* startDaemon(home);
        const run = yield* scriptOn(home.home);
        yield* run("pico/loop/archive", { session: review[0], archived: false });
        const fresh = yield* launch(home.home, userData);
        yield* promise(() =>
          fresh.page.addInitScript(`
          globalThis.noticeSeen = false;
          new MutationObserver(() => {
            if (document.querySelector("section[aria-label='Archived session']"))
              globalThis.noticeSeen = true;
          }).observe(document, { subtree: true, childList: true });`),
        );
        yield* promise(() => fresh.page.reload());
        yield* promise(() => field(fresh, review[0]).waitFor({ timeout: 15_000 }));
        yield* settled(statesOf(home.home), (all) => all[review[0]]?.archived === false);
        expect(yield* noticeSeen(fresh)).toBe(false);
        yield* quit(fresh);
        yield* last.stop;
      }).pipe(Effect.scoped),
    300_000,
  );
});
