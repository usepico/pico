import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, quit } from "../test/electron.ts";
import { homeWithMessages, longSession, standing, typeInBox } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { newSpace, panels, promise, settled, spaces } from "../test/layout-window.ts";
import { boxOf, launchWithBox, rowsOf, sessions } from "../test/palette-home.ts";
import { FirstParty } from "../test/pico.ts";

const [layoutId] = sessions.layout;
const [tideId] = sessions.tide;

const messagesFor = (window: Parameters<typeof rowsOf>[0], query: string, rows: number) =>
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

const inMessage = ({ page }: Parameters<typeof rowsOf>[0], id: string) =>
  page.evaluate(
    (session) =>
      document.activeElement?.matches("textarea") === true &&
      document.activeElement.closest(`section[aria-label="Session ${session}"]`) !== null,
    id,
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the messages group of the desktop window's search box", (it) => {
  it.effect(
    "finds a word said by the user and by the assistant, Chinese words too, and opens the session at the message, marked also with reduced motion, with the message field focused",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithMessages;
        const window = yield* launchWithBox(home.home, yield* tempDir);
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
              text.includes("the tide chart is stale") && text.includes("Fix flaky layout test"),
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
          (now) => now?.marked === true && now.visible,
        );
        yield* settled(
          promise(() => inMessage(window, tideId)),
          (focused) => focused,
        );
        yield* settled(standing(window, tideId, "查一下潮汐表"), (now) => now?.marked === false);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows the Space and tab that hold the session, with no second tab, moves the view to the message although the tab was scrolled elsewhere, and moves again for a second and for the same hit",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithMessages;
        const window = yield* launchWithBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* promise(() =>
          page
            .getByRole("button", { name: "Sessions" })
            .first()
            .click()
            .catch(() => undefined),
        );
        const scroller = page.locator(
          `section[aria-label="Session ${layoutId}"] [aria-label="Conversation"]`,
        );
        yield* press(window, mod("k"));
        yield* typeInBox(window, "stale");
        yield* settled(rowsOf(window), (shown) => shown.at(-1)?.group === "Messages", "20 seconds");
        yield* press(window, "Enter");
        yield* promise(() => scroller.waitFor());
        yield* newSpace(window);
        yield* settled(spaces(window), (shown) => shown.at(-1)?.endsWith("*") === true);
        yield* messagesFor(window, "stale", 1);
        yield* press(window, "Enter");
        yield* settled(spaces(window), (shown) => shown[0]?.endsWith("*") === true);
        expect(
          yield* promise(() => page.locator(`section[aria-label="Session ${layoutId}"]`).count()),
        ).toBe(1);
        yield* settled(
          standing(window, layoutId, "the tide chart is stale"),
          (now) => now?.marked === true,
        );
        yield* promise(() => scroller.evaluate((element) => void (element.scrollTop = -4000)));
        yield* settled(
          promise(() => inMessage(window, layoutId)),
          (focused) => focused,
        );
        yield* messagesFor(window, "stale", 1);
        yield* press(window, "Enter");
        yield* settled(
          standing(window, layoutId, "the tide chart is stale"),
          (now) => now?.marked === true,
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "lands on a message early in a conversation of 2000 entries, keeps it there while an entry is written at the end, leaves child sessions out, and shows the conversation at its usual place after a restart",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithMessages;
        const userData = yield* tempDir;
        const window = yield* launchWithBox(home.home, userData);
        yield* settled(panels(window), (shown) => shown.length === 1);
        const group = yield* messagesFor(window, "lighthouse beam", 1);
        expect(group?.rows).toHaveLength(1);
        yield* press(window, "Enter");
        yield* settled(
          standing(window, longSession, "the lighthouse beam needs oiling"),
          (now) => now !== null && now.visible && Math.abs(now.off) < 60,
          "30 seconds",
        );
        const landed = yield* standing(window, longSession, "the lighthouse beam needs oiling");
        expect(Math.abs(landed?.off ?? 9999)).toBeLessThan(60);
        yield* script("pico/transcript/write", {
          session: longSession,
          entries: [{ kind: "input", data: { from: "pico/server", text: "a late note" } }],
        } as never);
        yield* Effect.sleep("1500 millis");
        const kept = yield* standing(window, longSession, "the lighthouse beam needs oiling");
        expect(Math.abs((kept?.off ?? 9999) - (landed?.off ?? 0))).toBeLessThan(5);

        yield* messagesFor(window, "tide chart", 2);
        const texts = (yield* rowsOf(window)).at(-1)?.rows.map(({ text }) => text) ?? [];
        expect(texts.some((text) => text.includes("for the child"))).toBe(false);
        yield* press(window, "Escape");

        yield* quit(window);
        const again = yield* launchWithBox(home.home, userData);
        yield* settled(panels(again), (shown) => shown.length === 1);
        yield* Effect.sleep("2500 millis");
        const restored = yield* standing(again, longSession, "note 0");
        expect(restored?.marked ?? false).toBe(false);
      }).pipe(Effect.scoped),
    300_000,
  );
});
