import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import {
  arrivingLog,
  beamOf,
  endedRun,
  lampOf,
  layoutTalk,
  lighthouse,
  longTalk,
  pickRow,
  shortTalk,
  standing,
  tideTalk,
  typeInBox,
  unreadTalk,
  watchArriving,
  watchMarks,
  type Words,
} from "../test/history-home.ts";
import { Harbor, mod, press } from "../test/keys-home.ts";
import {
  closeTab,
  newSpace,
  panels,
  promise,
  settled,
  spaces,
  textIn,
} from "../test/layout-window.ts";
import { historyPlugins } from "../test/plugin-lists.ts";
import { addSessions, boxOf, launchWithBox, rowsOf, newSessionId } from "../test/palette-home.ts";

const launched = (home: string, userData: string) =>
  Effect.tap(launchWithBox(home, userData), watchMarks);

// The home is the file's shared one: each test makes the sessions it uses, with ids and words no other test
// uses, so that what it searches for finds only them.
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

layer(Layer.mergeAll(BuiltApp.layer, Harbor.layerWith(historyPlugins)), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the messages group of the desktop window's search box", (it) => {
  it.effect(
    "finds a word said by the user and by the assistant, Chinese words too, and opens the session at the message, marked also with reduced motion, with the message field focused, and at the text of a reply that began with thinking and a command",
    () =>
      Effect.gen(function* () {
        const made = yield* Harbor.home;
        const [layoutId, tideId] = [newSessionId(), newSessionId()];
        yield* addSessions(made, [
          [layoutId, "Fix flaky layout test"],
          [tideId, "Check the tide tables"],
        ]);
        yield* layoutTalk(made, layoutId);
        yield* tideTalk(made, tideId);
        const window = yield* launched(made.home.home, yield* tempDir);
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
        const made = yield* Harbor.home;
        const longSession = newSessionId();
        yield* longTalk(made, longSession, lighthouse);
        const [beam, lamp] = [beamOf(lighthouse), lampOf(lighthouse)];
        const window = yield* launched(made.home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* messagesFor(window, lighthouse.place, 2);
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
        yield* messagesFor(window, lighthouse.place, 2);
        yield* pickRow(window, beam);
        yield* settled(spaces(window), (shown) => shown[0]?.endsWith("*") === true);
        expect(
          yield* promise(() =>
            page.locator(`section[aria-label="Session ${longSession}"]`).count(),
          ),
        ).toBe(1);
        yield* here(window, longSession, beam);

        yield* messagesFor(window, lighthouse.place, 2);
        yield* pickRow(window, lamp);
        const second = yield* here(window, longSession, lamp);
        expect(second?.mostMarked).toBe(1);
        expect((yield* standing(window, longSession, beam))?.visible).toBe(false);

        yield* scrollToEnd(window, longSession);
        yield* settled(standing(window, longSession, lamp), (now) => now?.visible === false);
        yield* messagesFor(window, lighthouse.place, 2);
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
        const made = yield* Harbor.home;
        const { script } = made;
        const [longSession, tideId, childId] = [newSessionId(), newSessionId(), newSessionId()];
        const words: Words = { place: "beacon", fix: "polishing", reading: "Tide" };
        const beam = beamOf(words);
        yield* longTalk(made, longSession, words);
        yield* addSessions(made, [[tideId, "Check Tuesday's tables"]]);
        yield* tideTalk(made, tideId, "quay", false);
        yield* script("pico/sessions/spawn", {
          prompt: "the quay chart for the child",
          cwd: made.home.dir,
          session: tideId,
          id: childId,
        });
        const userData = yield* tempDir;
        const window = yield* launched(made.home.home, userData);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        const group = yield* messagesFor(window, words.fix, 1);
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
          page.evaluate(
            ({ words, session }) => {
              const scroller = document.querySelector(
                `section[aria-label="Session ${session}"] [aria-label="Conversation"]`,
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
            },
            { words: beam, session: longSession },
          ),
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

        yield* messagesFor(window, "quay chart", 2);
        const texts = (yield* rowsOf(window)).at(-1)?.rows.map(({ text }) => text) ?? [];
        // The parent holds a notice of the child's run, which matches; the child's own prompt, in a session without a
        // title, would show as "New session".
        expect(texts.filter((text) => text.endsWith("New session"))).toStrictEqual([]);
        expect(texts.some((text) => text.includes("for the child"))).toBe(true);
        yield* press(window, "Escape");

        yield* quit(window);
        const again = yield* launched(made.home.home, userData);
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
        const made = yield* Harbor.home;
        const { script } = made;
        const unreadSession = newSessionId();
        yield* unreadTalk(made, unreadSession, "mooring", "Saturday berths 4");
        const shortSession = newSessionId();
        yield* shortTalk(made, shortSession, "tugboat", "Noon schedule 4");
        const window = yield* launched(made.home.home, yield* tempDir);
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
        const made = yield* Harbor.home;
        const { script } = made;
        const unreadSession = newSessionId();
        yield* unreadTalk(made, unreadSession, "anchorage", "Saturday berths 5");
        const window = yield* launched(made.home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* emulateFocus(window, true);
        yield* messagesFor(window, "anchorage", 1);
        yield* pickRow(window, "anchorage");
        yield* here(window, unreadSession, "anchorage is free");
        yield* scrollToEnd(window, unreadSession);
        yield* settled(
          standing(window, unreadSession, "anchorage is free"),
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
        yield* messagesFor(window, "anchorage", 1);
        yield* pickRow(window, "anchorage");
        yield* settled(spaces(window), (shown) => shown[0]?.endsWith("*") === true);
        yield* here(window, unreadSession, "anchorage is free");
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
        const made = yield* Harbor.home;
        const { script } = made;
        const unreadSession = newSessionId();
        yield* unreadTalk(made, unreadSession, "wharf", "Saturday berths 6");
        const window = yield* launched(made.home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* emulateFocus(window, true);
        yield* messagesFor(window, "wharf", 1);
        yield* pickRow(window, "wharf");
        yield* here(window, unreadSession, "wharf is free");
        yield* scrollToEnd(window, unreadSession);
        yield* settled(
          standing(window, unreadSession, "wharf is free"),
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
        yield* messagesFor(window, "wharf", 1);
        yield* pickRow(window, "wharf");
        yield* here(window, unreadSession, "wharf is free");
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
        const made = yield* Harbor.home;
        const [shortSession, longSession] = [newSessionId(), newSessionId()];
        yield* shortTalk(made, shortSession, "ferry", "Noon schedule 7");
        yield* longTalk(made, longSession, { place: "buoy", fix: "painting", reading: "Gauge" });
        const window = yield* launched(made.home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        for (const [session, query, words, sent] of [
          [shortSession, "ferry is free", "Which ferry is free at noon?", "Thank you, ferry."],
          [longSession, "Gauge reading 1998", "Gauge reading 1998", "One more reading, please."],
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
        const made = yield* Harbor.home;
        const { script } = made;
        const [layoutId, tideId] = [newSessionId(), newSessionId()];
        yield* addSessions(made, [
          [layoutId, "Fix the harbor dashboard"],
          [tideId, "Check Monday's tables"],
        ]);
        yield* layoutTalk(
          made,
          layoutId,
          "The dredge chart is outdated on the harbor dashboard again. Can you find out why?",
          "It now reloads when the page regains focus.",
        );
        yield* tideTalk(made, tideId, "dredge", false);
        const window = yield* launched(made.home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* messagesFor(window, "dredge chart", 2);
        yield* script("pico/transcript/delete", { session: tideId } as never);
        yield* pickRow(window, "Checked the dredge chart");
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
        yield* messagesFor(window, "outdated", 1);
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
        expect(yield* standing(window, layoutId, "outdated")).toBeNull();
        expect(
          yield* promise(() => section.getByRole("textbox", { name: "Message" }).count()),
        ).toBe(1);
      }).pipe(Effect.scoped),
    300_000,
  );
});
