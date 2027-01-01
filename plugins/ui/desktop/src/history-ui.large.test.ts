import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import {
  arrivingLog,
  endedRun,
  homeWithMessages,
  longSession,
  pickRow,
  shortSession,
  standing,
  typeInBox,
  unreadSession,
  watchArriving,
  watchMarks,
} from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import {
  closeTab,
  newSpace,
  panels,
  promise,
  settled,
  spaces,
  textIn,
} from "../test/layout-window.ts";
import { boxOf, launchWithBox, rowsOf, sessions } from "../test/palette-home.ts";
import { FirstParty } from "../test/pico.ts";

const [layoutId] = sessions.layout;
const [tideId] = sessions.tide;
const beam = "lighthouse beam needs oiling";
const lamp = "lighthouse lamp needs a new bulb";

const launched = (home: string, userData: string) =>
  Effect.tap(launchWithBox(home, userData), watchMarks);

const messagesFor = (window: Window, query: string, rows: number) =>
  Effect.gen(function* () {
    yield* press(window, mod("k"));
    yield* promise(() => boxOf(window).waitFor());
    yield* typeInBox(window, query);
    yield* settled(
      rowsOf(window),
      (shown) => shown.at(-1)?.group === "Messages" && (shown.at(-1)?.rows.length ?? 0) >= rows,
      "20 seconds",
    );
    return (yield* rowsOf(window)).at(-1);
  });

const inMessage = ({ page }: Window, id: string) =>
  page.evaluate(
    (session) =>
      document.activeElement?.matches("[data-message-field]") === true &&
      document.activeElement.closest(`section[aria-label="Session ${session}"]`) !== null,
    id,
  );

const scrollerOf = ({ page }: Window, session: string) =>
  page.locator(`section[aria-label="Session ${session}"] [aria-label="Conversation"]`);

// The person scrolls the conversation to its end: a wheel turn, which ends a hold, and the position.
const scrollToEnd = (window: Window, session: string) =>
  promise(() =>
    scrollerOf(window, session).evaluate((element) => {
      element.dispatchEvent(new WheelEvent("wheel", { deltaY: 100 }));
      element.scrollTop = 0;
    }),
  );

const readThrough = (
  script: (action: string, input: never) => Effect.Effect<unknown>,
  session: string,
) =>
  Effect.map(
    script("pico/unread/read", { session, through: 1 } as never),
    (answer) => (answer as { through: number }).through,
  );

const emulateFocus = ({ page }: Window, enabled: boolean) =>
  promise(async () => {
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setFocusEmulationEnabled", { enabled });
  });

const sendFrom = (window: Window, session: string, text: string) =>
  Effect.gen(function* () {
    const field = window.page
      .locator(`section[aria-label="Session ${session}"]`)
      .getByRole("textbox", { name: "Message" });
    yield* promise(() => field.click());
    yield* promise(() => field.fill(text));
    yield* press(window, "Enter");
  });

const here = (window: Window, session: string, words: string) =>
  settled(
    standing(window, session, words),
    (now) => now !== null && now.visible && now.whole,
    "30 seconds",
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the messages group of the desktop window's search box", (it) => {
  it.effect(
    "finds a word said by the user and by the assistant, Chinese words too, and opens the session at the message, marked also with reduced motion, with the message field focused, and at the text of a reply that began with thinking and a command",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithMessages;
        const window = yield* launched(home.home, yield* tempDir);
        const { page } = window;
        yield* promise(() => page.emulateMedia({ reducedMotion: "reduce" }));
        yield* settled(panels(window), (shown) => shown.length === 1);
        const group = yield* messagesFor(window, "tide chart", 2);
        const texts = group?.rows.map(({ text }) => text) ?? [];
        expect(
          texts.some(
            (text) =>
              text.includes("Checked the tide chart") && text.includes("Check the tide tables"),
          ),
        ).toBe(true);
        expect(
          texts.some(
            (text) =>
              text.includes("tide chart is stale") && text.includes("Fix flaky layout test"),
          ),
        ).toBe(true);
        expect(
          yield* promise(() => boxOf(window).locator("mark, b, strong").allInnerTexts()),
        ).toContain("tide");
        yield* typeInBox(window, "潮汐");
        const chinese = yield* settled(
          rowsOf(window),
          (shown) => shown.at(-1)?.group === "Messages" && shown.at(-1)?.rows.length === 1,
        );
        expect(chinese.at(-1)?.rows[0]?.text).toContain("查一下潮汐表");
        yield* press(window, "Enter");
        const section = page.locator(`section[aria-label="Session ${tideId}"]`);
        yield* promise(() => section.waitFor());
        yield* settled(
          standing(window, tideId, "查一下潮汐表"),
          (now) => now?.everMarked === true && now.visible,
        );
        yield* settled(
          promise(() => inMessage(window, tideId)),
          (focused) => focused,
        );
        yield* settled(standing(window, tideId, "查一下潮汐表"), (now) => now?.marked === false);

        yield* messagesFor(window, "refetches", 1);
        yield* press(window, "Enter");
        const landed = yield* settled(
          standing(window, layoutId, "It now refetches"),
          (now) => now?.everMarked === true,
        );
        expect(landed?.type).toBe("assistant");
        expect(landed?.mostMarked).toBe(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows the Space and tab that hold a long conversation, with no second tab, and moves its view to the message picked, to a second message, and again to the first after the person scrolled away",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithMessages;
        const window = yield* launched(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* messagesFor(window, "lighthouse", 2);
        yield* pickRow(window, beam);
        const first = yield* here(window, longSession, beam);
        expect(first?.everMarked).toBe(true);

        yield* scrollToEnd(window, longSession);
        const away = yield* settled(
          standing(window, longSession, beam),
          (now) => now !== null && !now.visible && now.atEnd,
        );
        expect(away?.visible).toBe(false);
        yield* newSpace(window);
        yield* settled(spaces(window), (shown) => shown.at(-1)?.endsWith("*") === true);
        yield* messagesFor(window, "lighthouse", 2);
        yield* pickRow(window, beam);
        yield* settled(spaces(window), (shown) => shown[0]?.endsWith("*") === true);
        expect(
          yield* promise(() =>
            page.locator(`section[aria-label="Session ${longSession}"]`).count(),
          ),
        ).toBe(1);
        yield* here(window, longSession, beam);

        yield* messagesFor(window, "lighthouse", 2);
        yield* pickRow(window, lamp);
        const second = yield* here(window, longSession, lamp);
        expect(second?.mostMarked).toBe(1);
        expect((yield* standing(window, longSession, beam))?.visible).toBe(false);

        yield* scrollToEnd(window, longSession);
        yield* settled(standing(window, longSession, lamp), (now) => now?.visible === false);
        yield* messagesFor(window, "lighthouse", 2);
        yield* pickRow(window, lamp);
        const again = yield* here(window, longSession, lamp);
        expect(again?.everMarked).toBe(true);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "lands on a message early in a conversation of 2000 entries while the person types at once, keeps it there while content above and below it grows and while a run writes at the end, leaves child sessions out, and shows the conversation at its end after a restart",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithMessages;
        const userData = yield* tempDir;
        const window = yield* launched(home.home, userData);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        const group = yield* messagesFor(window, "oiling", 1);
        expect(group?.rows).toHaveLength(1);
        yield* press(window, "Enter");
        yield* settled(
          promise(() => inMessage(window, longSession)),
          (focused) => focused,
          "30 seconds",
        );
        const typed = "while it loads";
        yield* promise(() => page.keyboard.type(typed, { delay: 35 }));
        const landed = yield* here(window, longSession, beam);
        expect(Math.abs(landed?.off ?? 9999)).toBeLessThan(60);
        expect(
          yield* promise(() =>
            textIn(
              page
                .locator(`section[aria-label="Session ${longSession}"]`)
                .getByRole("textbox", { name: "Message" }),
            ),
          ),
        ).toBe(typed);

        yield* promise(() =>
          page.evaluate((words) => {
            const scroller = document.querySelector(
              'section[aria-label^="Session 01KDVDNA006WS0A7AS7VS1T4S4"] [aria-label="Conversation"]',
            );
            const row = [...(scroller?.querySelectorAll("li[data-seqs]") ?? [])].find((each) =>
              each.textContent?.includes(words),
            ) as HTMLElement | undefined;
            const above = row?.previousElementSibling as HTMLElement | null;
            const below = row?.nextElementSibling as HTMLElement | null;
            // The browser's own scroll anchoring would keep the row in place too; the hold alone has to.
            if (scroller instanceof HTMLElement) scroller.style.overflowAnchor = "none";
            if (above) above.style.paddingBottom = "900px";
            if (below) below.style.paddingTop = "900px";
          }, beam),
        );
        yield* Effect.sleep("1 second");
        const grown = yield* standing(window, longSession, beam);
        expect(Math.abs((grown?.off ?? 9999) - (landed?.off ?? 0))).toBeLessThan(5);

        for (let n = 0; n < 25; n++) {
          yield* script("pico/transcript/write", {
            session: longSession,
            entries: [
              {
                kind: "input",
                key: `01KDVDNAZ9GMVY4WE7SY${String(n).padStart(6, "0")}`,
                data: { from: "pico/server", text: `Streaming note ${n}` },
              },
            ],
          } as never);
          yield* Effect.sleep("150 millis");
        }
        const kept = yield* standing(window, longSession, beam);
        expect(Math.abs((kept?.off ?? 9999) - (landed?.off ?? 0))).toBeLessThan(5);

        yield* messagesFor(window, "tide chart", 2);
        const texts = (yield* rowsOf(window)).at(-1)?.rows.map(({ text }) => text) ?? [];
        // The parent holds a notice of the child's run, which matches; the child's own prompt, in a session without a
        // title, would show as "New session".
        expect(texts.filter((text) => text.endsWith("New session"))).toStrictEqual([]);
        expect(texts.some((text) => text.includes("for the child"))).toBe(true);
        yield* press(window, "Escape");

        yield* quit(window);
        const again = yield* launched(home.home, userData);
        const restored = yield* settled(
          standing(again, longSession, "Streaming note 24"),
          (now) => now !== null,
          "30 seconds",
        );
        expect(restored?.visible).toBe(true);
        expect(restored?.atEnd).toBe(true);
        expect(restored?.marks).toBe(0);
        const target = yield* standing(again, longSession, beam);
        expect(target?.visible).toBe(false);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "does not count the end as seen while a place is held, and reports it once the person scrolls to it",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithMessages;
        const window = yield* launched(home.home, yield* tempDir);
        yield* emulateFocus(window, true);
        yield* settled(panels(window), (shown) => shown.length === 1);
        const before = yield* readThrough(script, unreadSession);
        yield* messagesFor(window, "mooring", 1);
        yield* press(window, "Enter");
        yield* here(window, unreadSession, "mooring is free");
        yield* Effect.sleep("2 seconds");
        expect(yield* readThrough(script, unreadSession)).toBe(before);
        yield* scrollToEnd(window, unreadSession);
        yield* settled(
          Effect.map(readThrough(script, unreadSession), (through) => through > before),
          (moved) => moved,
          "10 seconds",
        );

        const shortBefore = yield* readThrough(script, shortSession);
        yield* messagesFor(window, "tugboat desk", 1);
        yield* pickRow(window, "tugboat desk");
        yield* here(window, shortSession, "tugboat desk");
        yield* settled(
          standing(window, shortSession, "tugboat desk"),
          (now) => now?.visible === true && now.atEnd,
          "30 seconds",
        );
        yield* settled(
          Effect.map(readThrough(script, shortSession), (through) => through > shortBefore),
          (moved) => moved,
          "10 seconds",
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "does not count the end as seen when a place reveals a tab of another Space that stands at its end with an unread mark",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithMessages;
        const window = yield* launched(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* emulateFocus(window, true);
        yield* messagesFor(window, "mooring", 1);
        yield* pickRow(window, "mooring");
        yield* here(window, unreadSession, "mooring is free");
        yield* scrollToEnd(window, unreadSession);
        yield* settled(
          standing(window, unreadSession, "mooring is free"),
          (now) => now !== null && !now.visible && now.atEnd,
        );
        yield* newSpace(window);
        yield* settled(spaces(window), (shown) => shown.at(-1)?.endsWith("*") === true);
        // The tab stands at its end, in a Space nobody sees, when a run ends in it: its mark is unread again.
        yield* script("pico/transcript/write", {
          session: unreadSession,
          entries: endedRun("Berth 42 is taken too."),
        } as never);
        yield* Effect.sleep("1 second");
        const before = yield* readThrough(script, unreadSession);
        yield* messagesFor(window, "mooring", 1);
        yield* pickRow(window, "mooring");
        yield* settled(spaces(window), (shown) => shown[0]?.endsWith("*") === true);
        yield* here(window, unreadSession, "mooring is free");
        yield* Effect.sleep("2 seconds");
        expect(yield* readThrough(script, unreadSession), "after reveal").toBe(before);
        expect(
          yield* promise(() =>
            page.locator(`section[aria-label="Session ${unreadSession}"]`).count(),
          ),
        ).toBe(1);
        yield* scrollToEnd(window, unreadSession);
        yield* settled(
          Effect.map(readThrough(script, unreadSession), (through) => through > before),
          (moved) => moved,
          "10 seconds",
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "does not count the end as seen when a place opens a session again whose rows the window still holds, after it went unread once more",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithMessages;
        const window = yield* launched(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* emulateFocus(window, true);
        yield* messagesFor(window, "mooring", 1);
        yield* pickRow(window, "mooring");
        yield* here(window, unreadSession, "mooring is free");
        yield* scrollToEnd(window, unreadSession);
        yield* settled(
          standing(window, unreadSession, "mooring is free"),
          (now) => now !== null && !now.visible && now.atEnd,
        );
        yield* closeTab(window, page.locator(`section[aria-label="Session ${unreadSession}"]`));
        yield* settled(
          promise(() => page.locator(`section[aria-label="Session ${unreadSession}"]`).count()),
          (count) => count === 0,
        );
        yield* script("pico/transcript/write", {
          session: unreadSession,
          entries: endedRun("Berth 43 is taken too."),
        } as never);
        yield* Effect.sleep("1 second");
        const before = yield* readThrough(script, unreadSession);
        yield* messagesFor(window, "mooring", 1);
        yield* pickRow(window, "mooring");
        yield* here(window, unreadSession, "mooring is free");
        yield* Effect.sleep("2 seconds");
        expect(yield* readThrough(script, unreadSession)).toBe(before);
        yield* scrollToEnd(window, unreadSession);
        yield* settled(
          Effect.map(readThrough(script, unreadSession), (through) => through > before),
          (moved) => moved,
          "10 seconds",
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "follows the end after the person sends a message from a conversation picked near its end, a short one and a long one",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithMessages;
        const window = yield* launched(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        for (const [session, query, words, sent] of [
          [
            shortSession,
            "tugboat is free",
            "Which tugboat is free at noon?",
            "Thank you, tugboat.",
          ],
          [longSession, "Tide reading 1998", "Tide reading 1998", "One more reading, please."],
        ] as const) {
          yield* messagesFor(window, query, 1);
          yield* pickRow(window, words);
          const picked = yield* here(window, session, words);
          expect(picked?.everMarked).toBe(true);
          yield* sendFrom(window, session, sent);
          const after = yield* settled(
            standing(window, session, sent),
            (now) => now !== null && now.whole && now.atEnd,
            "30 seconds",
          );
          expect(after?.type).toBe("user");
          expect(after?.atEnd).toBe(true);
        }
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "settles on a session deleted after the search, and on a message a rewind hid, with no page left loading",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithMessages;
        const window = yield* launched(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* messagesFor(window, "tide chart", 2);
        yield* script("pico/transcript/delete", { session: tideId } as never);
        yield* pickRow(window, "Checked the tide chart");
        const gone = page.locator(`section[aria-label="Session ${tideId}"]`);
        yield* promise(() =>
          gone.getByText("This session was deleted.").waitFor({ timeout: 15_000 }),
        );

        const entries = (yield* script("pico/transcript/read", {
          session: layoutId,
          where: { _tag: "In", field: "kind", values: ["input"] },
        } as never)) as { entries: ReadonlyArray<{ seq: number }> };
        const beforeFirst = (yield* script("pico/transcript/read", {
          session: layoutId,
          before: entries.entries[0]?.seq,
          order: "desc",
          limit: 1,
        } as never)) as { entries: ReadonlyArray<{ seq: number }> };
        yield* script("pico/rewind/to", {
          session: layoutId,
          id: "01KDVDNAZ9GMVY4WD7SYREWND1",
          after: beforeFirst.entries[0]?.seq,
        } as never);
        const after = "Did the rewind go through?";
        yield* script("pico/transcript/write", {
          session: layoutId,
          entries: [
            {
              kind: "input",
              key: "01KDVDNAZ9GMVY4WD7SYAFTER1",
              data: { from: "pico/server", text: after },
            },
          ],
        } as never);
        yield* messagesFor(window, "stale", 1);
        yield* watchArriving(window, layoutId, after);
        yield* press(window, "Enter");
        const section = page.locator(`section[aria-label="Session ${layoutId}"]`);
        yield* promise(() => section.waitFor());
        // The message sent after the rewind shows only once the page has its entries and has hidden the
        // taken-back ones, so a check made before that cannot pass.
        yield* settled(
          standing(window, layoutId, after),
          (now) => now?.visible === true,
          "30 seconds",
        );
        // The conversation waits for the place of the taken-back message and must give that up by itself,
        // not at its 10 s limit: the wait ended no later than 2 s after the new message showed.
        const log = yield* settled(
          arrivingLog(window),
          ({ removed, shown }) => removed.length > 0 && shown !== null,
          "20 seconds",
        );
        expect(log.set.length).toBeGreaterThan(0);
        expect((log.removed[0] ?? Infinity) - (log.shown ?? 0)).toBeLessThan(2_000);
        yield* Effect.sleep("2 seconds");
        expect(yield* promise(() => section.innerText())).not.toContain("Loading");
        expect(yield* standing(window, layoutId, "stale")).toBeNull();
        expect(
          yield* promise(() => section.getByRole("textbox", { name: "Message" }).count()),
        ).toBe(1);
      }).pipe(Effect.scoped),
    300_000,
  );
});
