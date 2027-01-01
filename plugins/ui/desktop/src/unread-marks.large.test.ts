import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import type { CDPSession, Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, shownOnLinux, type Window } from "../test/electron.ts";
import {
  openFromMenu,
  panels,
  promise,
  sessionRow,
  sidebarToggle,
  spaces,
  tabIn,
  textIn,
} from "../test/layout-window.ts";
import {
  asking,
  failing,
  FirstParty,
  holding,
  picoHomeWith,
  scriptOn,
  startDaemon,
} from "../test/pico.ts";
import { mod, press as pressKey } from "../test/keys-home.ts";
import { openerOf, rowOf } from "../test/session-tree.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const ids = [1, 2, 3, 4, 5, 6].map((n) => `01KDVDNA006WS0A7AS7VS1T4M${n}`);
const [ask, run, fail, done, seen, live] = ids as [string, string, string, string, string, string];
const question = [{ question: "Which name?", options: [{ label: "Maple" }] }];

let inputs = 0;
const input = () => `01KDVDNAZ9GMVY4WV00000${String((inputs += 1)).padStart(4, "0")}`;

const start = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  let daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/demo`;
  yield* makeDirectory(project);
  const { id: workspace } = (yield* script("pico/workspaces/create", {
    name: "demo",
    projects: [project],
  })) as { readonly id: string };
  const make = (session: string) =>
    Effect.gen(function* () {
      yield* script("pico/loop/create", { id: session, cwd: project, model });
      yield* script("pico/workspaces/open", { workspace, session });
    });
  const send = (session: string, text: string) =>
    script("pico/loop/send", { session, id: input(), text });
  // The daemon starts again with pico/unread on or off, as when the user changes the setting.
  const restartWith = (enabled: boolean) =>
    Effect.gen(function* () {
      yield* daemon.stop;
      yield* promise(() =>
        Bun.write(
          `${home.home}/user/pico.toml`,
          `[plugins."@usepico/unread"]\nenabled = ${enabled}\n`,
        ),
      );
      daemon = yield* startDaemon(home);
    });
  return { home, make, send, restartWith };
});

// Reads until check holds, every 100 ms for up to a minute: a run ends a moment after its message.
const eventually = <A>(read: Effect.Effect<A>, check: (value: A) => boolean) =>
  read.pipe(
    Effect.repeat({ schedule: Schedule.spaced("100 millis"), until: check }),
    Effect.timeoutOrElse({
      duration: "60 seconds",
      orElse: () => Effect.flatMap(read, (last) => Effect.die(`still ${JSON.stringify(last)}`)),
    }),
  );

// The mark that every drawn row of the session shows: the tree is drawn in the sidebar, in a Sessions tab and
// in the sidebar of each Space. Any other answer names the marks found, so that a test never matches it.
// By CSS, which also finds a row in a Space that is not shown, where a role would find none.
const markOf = (window: Window, session: string) =>
  promise(async () => {
    const marks = await openerOf(
      window.page.locator('nav[aria-label="Sessions"]'),
      session,
    ).evaluateAll((openers) => openers.map((opener) => opener.getAttribute("data-mark")));
    const [mark, ...rest] = marks;
    return marks.length > 0 && rest.every((other) => other === mark)
      ? mark
      : `${marks.length} rows: ${marks.join()}`;
  });

const marksAre = (
  window: Window,
  sessions: ReadonlyArray<string>,
  expected: ReadonlyArray<string | null>,
) =>
  eventually(
    Effect.forEach(sessions, (session) => markOf(window, session)),
    (marks) => JSON.stringify(marks) === JSON.stringify(expected),
  );

const markIs = (window: Window, session: string, expected: string | null) =>
  eventually(markOf(window, session), (mark) => mark === expected);

// The mark stays what it is for a while: what a person looks at for a second.
const stays = (window: Window, session: string, expected: string | null) =>
  Effect.gen(function* () {
    yield* Effect.sleep("1500 millis");
    expect(yield* markOf(window, session)).toBe(expected);
  });

const openWindow = (home: { readonly home: string }) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home.home],
      env: envWith(yield* tempDir),
    });
    yield* shownOnLinux(window);
    return window;
  });

// Playwright pins the window's focus to true; the page then answers as a window that is not in front.
// The setting lasts as long as the session that made it.
const emulations = new WeakMap<Window, Promise<CDPSession>>();
const inFront = (window: Window, front: boolean) =>
  promise(async () => {
    const session = emulations.get(window) ?? window.page.context().newCDPSession(window.page);
    emulations.set(window, session);
    await (await session).send("Emulation.setFocusEmulationEnabled", { enabled: front });
    // A window shown without a window manager may hold the focus itself, which the emulation does not take away.
    if (!front && process.platform === "linux")
      await window.app.evaluate(({ BrowserWindow }) =>
        BrowserWindow.getAllWindows().forEach((each) => each.blur()),
      );
    await window.page.waitForFunction((expected) => document.hasFocus() === expected, front, {
      polling: 100,
    });
  });

// Records each change of a row's mark with its time, until the page is gone.
const recordMarks = (window: Window) =>
  promise(() =>
    window.page.evaluate(() => {
      const log: Array<{ at: number; session: string; mark: string | null }> = [];
      Object.assign(globalThis, { marksLog: log });
      new MutationObserver((changes) => {
        for (const { target } of changes) {
          const row = target as Element;
          log.push({
            at: performance.now(),
            session: row.getAttribute("data-session") ?? "",
            mark: row.getAttribute("data-mark"),
          });
        }
      }).observe(document.body, {
        attributes: true,
        attributeFilter: ["data-mark"],
        subtree: true,
      });
    }),
  );

const marksLog = (window: Window) =>
  promise(() =>
    window.page.evaluate(
      () =>
        (
          globalThis as unknown as {
            marksLog: Array<{ at: number; session: string; mark: string | null }>;
          }
        ).marksLog,
    ),
  );

// A click that comes from the page. One that Playwright makes gives the page the focus, and nothing takes it
// back, so a window that has been clicked is in front for good.
const press = (locator: Locator) =>
  promise(() => locator.evaluate((element) => (element as HTMLElement).click()));

// The window takes a press on the toggle only once its handlers are in place, so the press repeats until the menu is open.
const pickTree = (window: Window) =>
  promise(async () => {
    const entry = window.page.getByRole("menuitemradio", { name: "Sessions", exact: true });
    for (let attempt = 0; attempt < 20 && (await entry.count()) === 0; attempt += 1) {
      await sidebarToggle(window).evaluate((toggle) => (toggle as HTMLElement).click());
      await entry.waitFor({ timeout: 1_000 }).catch(() => undefined);
    }
    await entry.evaluate((item) => (item as HTMLElement).click());
  });

const openTab = (window: Window, feature: string) => openFromMenu(window, 0, feature);

const conversationOf = (window: Window, session: string) =>
  window.page.locator(`section[aria-label="Session ${session}"]`);

const scrollerOf = (window: Window, session: string) =>
  conversationOf(window, session).locator('[aria-label="Conversation"]');

const tall = `say: ${"a paragraph of the answer\n\n".repeat(120)}`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "6 minutes",
})("the marks of the session tree in the desktop window", (it) => {
  it.effect(
    "draws a question, a run, a failure and news, ends each row's name with its mark, starts the titles at one x, and clears the news of a conversation seen at its end in the front window",
    () =>
      Effect.gen(function* () {
        const { home, make, send } = yield* start;
        for (const session of [ask, run, fail, done, seen]) yield* make(session);
        yield* send(ask, asking(question));
        yield* send(run, holding("x"));
        yield* send(fail, failing("x"));
        yield* send(done, "say: finished");
        yield* send(seen, "say: finished too");
        const window = yield* openWindow(home);
        yield* pickTree(window);
        const five = [ask, run, fail, done, seen];
        yield* marksAre(window, five, ["needs you", "running", "failed", "unread", "unread"]);

        const rows = five.map((session) => sessionRow(window, session));
        const names = yield* promise(() =>
          Promise.all(rows.map((row) => row.evaluate((each) => each.textContent ?? ""))),
        );
        expect(names.map((name) => name.split(" ").slice(-2).join(" "))).toStrictEqual([
          "Needs you",
          "x Running",
          "x Failed",
          "finished Unread",
          "too Unread",
        ]);
        const titleX = () =>
          promise(() =>
            Promise.all(
              five.map(
                async (session) =>
                  (
                    await rowOf(window.page.locator('nav[aria-label="Sessions"]'), session)
                      .getByTestId("workspaces-ui/own-row-title")
                      .boundingBox()
                  )?.x,
              ),
            ),
          );
        const before = yield* titleX();
        expect(new Set(before).size).toBe(1);

        yield* press(sessionRow(window, seen));
        yield* markIs(window, seen, null);
        yield* stays(window, done, "unread");
        expect(new Set(yield* titleX()).size).toBe(1);
        expect(yield* markOf(window, ask)).toBe("needs you");
        expect(yield* markOf(window, run)).toBe("running");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "clears the news of a conversation that was in front at its end the moment its run ends, and leaves it while the window is behind, the conversation is scrolled up, a tab or a Space hides it",
    () =>
      Effect.gen(function* () {
        const { home, make, send } = yield* start;
        yield* make(live);
        const window = yield* openWindow(home);
        yield* pickTree(window);
        yield* press(sessionRow(window, live));
        yield* promise(() => conversationOf(window, live).waitFor());
        yield* recordMarks(window);

        yield* send(live, "say: hello");
        yield* eventually(marksLog(window), (log) => log.at(-1)?.mark === null && log.length >= 2);
        expect(yield* markOf(window, live)).toBeNull();

        yield* inFront(window, false);
        yield* send(live, "say: again");
        yield* markIs(window, live, "unread");
        yield* stays(window, live, "unread");
        yield* inFront(window, true);
        yield* markIs(window, live, null);

        yield* send(live, tall);
        yield* eventually(
          promise(() =>
            conversationOf(window, live).getByText("a paragraph of the answer").count(),
          ),
          (count) => count > 10,
        );
        yield* stays(window, live, null);
        yield* promise(() =>
          scrollerOf(window, live).evaluate((el) => void (el.scrollTop = -el.scrollHeight)),
        );
        yield* send(live, "say: below");
        yield* markIs(window, live, "unread");
        yield* stays(window, live, "unread");
        yield* promise(() => scrollerOf(window, live).evaluate((el) => void (el.scrollTop = 0)));
        yield* markIs(window, live, null);

        yield* openTab(window, "Sessions");
        yield* send(live, "say: hidden");
        yield* markIs(window, live, "unread");
        yield* stays(window, live, "unread");
        const [tabs = []] = yield* panels(window);
        const others = tabs
          .map((tab) => tab.replace(/ \*$/u, ""))
          .filter((tab) => tab !== "Sessions");
        expect(others).toHaveLength(1);
        yield* promise(() => tabIn(window, 0, others[0] ?? "").click());
        yield* markIs(window, live, null);

        yield* press(window.page.getByRole("button", { name: "New Space", exact: true }));
        yield* send(live, "say: elsewhere");
        yield* markIs(window, live, "unread");
        yield* stays(window, live, "unread");
        const [space = ""] = yield* spaces(window);
        yield* promise(() =>
          window.page
            .getByRole("button", { name: space.replace(/ \*$/u, ""), exact: true })
            .click(),
        );
        yield* markIs(window, live, null);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps a question as Needs you through a look until it is answered, and clears the news of a session in every window when one window sees it",
    () =>
      Effect.gen(function* () {
        const { home, make, send } = yield* start;
        for (const session of [ask, done, fail]) yield* make(session);
        yield* send(ask, asking(question));
        yield* send(done, "say: finished");
        yield* send(fail, failing("x"));
        const first = yield* openWindow(home);
        const second = yield* openWindow(home);
        const windows = [first, second];
        for (const window of windows) {
          yield* pickTree(window);
          yield* marksAre(window, [ask, done, fail], ["needs you", "unread", "failed"]);
        }

        for (const session of [done, fail]) {
          yield* press(sessionRow(first, session));
          for (const window of windows) yield* markIs(window, session, null);
        }

        yield* press(sessionRow(first, ask));
        const card = first.page.locator("[data-ask-card]");
        yield* promise(() => card.waitFor({ timeout: 20_000 }));
        yield* stays(first, ask, "needs you");
        yield* stays(second, ask, "needs you");
        yield* promise(() => card.getByRole("radio", { name: /Maple/u }).check());
        yield* promise(() => card.getByRole("button", { name: "Send", exact: true }).click());
        for (const window of windows) yield* markIs(window, ask, null);
      }).pipe(Effect.scoped),
    300_000,
  );
  it.effect(
    "marks and reports again when pico/unread is turned off and on in a window that stays open, also for a conversation opened while it was off",
    () =>
      Effect.gen(function* () {
        const { home, make, send, restartWith } = yield* start;
        yield* make(done);
        yield* make(fail);
        yield* send(done, "say: finished");
        yield* send(fail, failing("x"));
        const window = yield* openWindow(home);
        yield* pickTree(window);
        yield* marksAre(window, [done, fail], ["unread", "failed"]);

        yield* restartWith(false);
        yield* marksAre(window, [done, fail], [null, null]);
        yield* restartWith(true);
        yield* marksAre(window, [done, fail], ["unread", "failed"]);
        yield* restartWith(false);
        yield* marksAre(window, [done, fail], [null, null]);

        yield* press(sessionRow(window, done));
        yield* promise(() => conversationOf(window, done).waitFor());
        yield* restartWith(true);
        yield* markIs(window, fail, "failed");
        yield* markIs(window, done, null);
        yield* stays(window, done, null);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "clears the news of an older session clicked after a newer one, when it replaces the newer one in the same tab",
    () =>
      Effect.gen(function* () {
        const { home, make, send } = yield* start;
        for (const session of [done, seen]) yield* make(session);
        yield* send(done, "say: older");
        yield* Effect.sleep("2 seconds");
        yield* send(seen, "say: newer");
        const window = yield* openWindow(home);
        yield* pickTree(window);
        yield* marksAre(window, [done, seen], ["unread", "unread"]);
        yield* press(sessionRow(window, seen));
        yield* markIs(window, seen, null);
        yield* press(sessionRow(window, done));
        yield* promise(() => conversationOf(window, done).waitFor());
        expect((yield* panels(window)).flat()).toHaveLength(1);
        yield* markIs(window, done, null);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "clears the news of an older session opened by the search box after a newer one",
    () =>
      Effect.gen(function* () {
        const { home, make, send } = yield* start;
        for (const session of [done, seen]) yield* make(session);
        yield* send(done, "say: older");
        yield* Effect.sleep("2 seconds");
        yield* send(seen, "say: newer");
        const window = yield* openWindow(home);
        yield* pickTree(window);
        yield* marksAre(window, [done, seen], ["unread", "unread"]);
        yield* press(sessionRow(window, seen));
        yield* markIs(window, seen, null);
        yield* pressKey(window, mod("k"));
        yield* promise(() => window.page.getByRole("dialog", { name: "Search" }).waitFor());
        yield* promise(() => window.page.keyboard.type("older"));
        yield* promise(() =>
          window.page.getByTestId("palette-ui/option").filter({ hasText: "older" }).waitFor(),
        );
        yield* pressKey(window, "Enter");
        yield* promise(() => conversationOf(window, done).waitFor());
        yield* markIs(window, done, null);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows nothing of the text, caret, undo, scroll or open list of a session in the session that replaces it in the same tab",
    () =>
      Effect.gen(function* () {
        const { home, make, send } = yield* start;
        for (const session of [done, seen]) yield* make(session);
        yield* send(done, tall);
        yield* send(seen, tall);
        const window = yield* openWindow(home);
        yield* pickTree(window);
        yield* press(sessionRow(window, done));
        yield* promise(() => conversationOf(window, done).waitFor());
        const fieldOf = (session: string) =>
          conversationOf(window, session).getByTestId("composer-ui/field");
        const options = window.page.getByTestId("composer-ui/option");
        const scrollOf = (session: string) =>
          promise(() =>
            scrollerOf(window, session).evaluate((element) => ({
              top: Math.round(element.scrollTop),
              long: element.scrollHeight > element.clientHeight * 2,
            })),
          );
        const settledTop = (session: string) =>
          Effect.gen(function* () {
            yield* eventually(scrollOf(session), ({ long }) => long);
            yield* Effect.sleep("1 second");
            return (yield* scrollOf(session)).top;
          });
        const opened = yield* settledTop(done);
        yield* promise(async () => {
          await fieldOf(done).click();
          await window.page.keyboard.type("abcd");
          await window.page.keyboard.press("ArrowLeft");
          await window.page.keyboard.press("ArrowLeft");
          await window.page.keyboard.type(" @");
          await window.page.waitForFunction(
            () => document.querySelector('[data-testid="composer-ui/option"]') !== null,
          );
          const box = await scrollerOf(window, done).boundingBox();
          await window.page.mouse.move((box?.x ?? 0) + 20, (box?.y ?? 0) + 40);
          await window.page.mouse.wheel(0, -1500);
          await window.page.waitForTimeout(500);
        });
        expect(Math.abs((yield* scrollOf(done)).top - opened)).toBeGreaterThan(50);
        expect(yield* promise(() => textIn(fieldOf(done)))).toBe("ab @cd");

        yield* press(sessionRow(window, seen));
        yield* promise(() => conversationOf(window, seen).waitFor());
        expect((yield* panels(window)).flat()).toHaveLength(1);
        expect(yield* promise(() => conversationOf(window, done).count())).toBe(0);
        expect(Math.abs((yield* settledTop(seen)) - opened)).toBeLessThan(3);
        expect(yield* promise(() => options.count())).toBe(0);
        expect(yield* promise(() => textIn(fieldOf(seen)))).toBe("");
        yield* promise(async () => {
          await fieldOf(seen).click();
          await window.page.keyboard.type("Z");
          await window.page.keyboard.press("ControlOrMeta+z");
          await window.page.keyboard.press("ControlOrMeta+z");
        });
        expect(yield* promise(() => textIn(fieldOf(seen)))).toBe("");
      }).pipe(Effect.scoped),
    240_000,
  );
});
