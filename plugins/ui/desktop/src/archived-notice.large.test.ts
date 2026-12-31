import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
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
import { pickSidebar, promise, resize, sessionRow, settled } from "../test/layout-window.ts";
import { boxOf, launchWithBox, rowsOf } from "../test/palette-home.ts";
import { FirstParty } from "../test/pico.ts";
import { statesOf } from "../test/session-menus.ts";
import { typeInBox } from "../test/history-home.ts";

const search = (window: Window, query: string) =>
  Effect.gen(function* () {
    yield* press(window, mod("k"));
    yield* promise(() => boxOf(window).waitFor());
    yield* typeInBox(window, query);
    yield* promise(() => window.page.waitForTimeout(1_000));
    const shown = yield* rowsOf(window);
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
    yield* promise(() => window.page.waitForTimeout(1_000));
    yield* promise(() =>
      boxOf(window).getByRole("option").filter({ hasText: words }).first().click(),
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
    "shows no notice for a session that is not archived, shows one when it is archived from outside, and unarchives with a sent message",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithArchived;
        const window = yield* launchWithBox(home.home, yield* tempDir);
        yield* pickSidebar(window, "Sessions");
        yield* promise(() => sessionRow(window, warm[0]).click());
        yield* promise(() => section(window, warm[0]).waitFor());
        yield* promise(() => window.page.waitForTimeout(1_000));
        expect(yield* promise(() => notice(window, warm[0]).count())).toBe(0);
        yield* script("pico/loop/archive", { session: warm[0], archived: true });
        yield* promise(() => notice(window, warm[0]).waitFor());
        yield* script("pico/loop/archive", { session: warm[0], archived: false });
        yield* promise(() => notice(window, warm[0]).waitFor({ state: "hidden" }));

        yield* openFromBox(window, "cache", second[1]);
        yield* promise(() => notice(window, second[0]).waitFor());
        const field = section(window, second[0]).getByRole("textbox", { name: "Message" });
        yield* promise(() => field.click());
        yield* promise(() => field.fill("hello"));
        yield* press(window, "Enter");
        yield* promise(() => notice(window, second[0]).waitFor({ state: "hidden" }));
        expect((yield* statesOf(home.home))[second[0]]?.archived).toBe(false);
        yield* promise(() => sessionRow(window, second[0]).waitFor());
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "does not overflow at a width of 390 px",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithArchived;
        const window = yield* launchWithBox(home.home, yield* tempDir);
        yield* openFromBox(window, "cache", attic[1]);
        yield* promise(() => notice(window, attic[0]).waitFor());
        yield* resize(window, 390, 800);
        yield* promise(() => window.page.waitForTimeout(500));
        const box = yield* promise(() =>
          notice(window, attic[0]).evaluate((element) => ({
            scroll: element.scrollWidth,
            client: element.clientWidth,
            right: element.getBoundingClientRect().right,
            width: innerWidth,
          })),
        );
        expect(box.scroll).toBeLessThanOrEqual(box.client);
        expect(box.right).toBeLessThanOrEqual(box.width);
      }).pipe(Effect.scoped),
    300_000,
  );
});
