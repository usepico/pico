import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, quit, shownOnLinux, type Window } from "../test/electron.ts";
import { pickSidebar, promise, settled } from "../test/layout-window.ts";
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
import { pointerAway, treeOf } from "../test/session-menus.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const question = [{ question: "Which name?", options: [{ label: "Maple" }] }];
const idOf = (n: number) => `01KDVDNA006WS0A7AS7VS1T4F${"0123456789ABCDEFGHJK"[n]}`;

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
// A session id whose creation time is ms: a session with no message sorts by it, above one that has a message from before.
const idAt = (ms: number, n: number) => {
  let time = "";
  for (let rest = ms, at = 0; at < 10; at++, rest = Math.floor(rest / 32))
    time = crockford[rest % 32] + time;
  return `${time}${"0".repeat(14)}${crockford[n]}0`;
};

let inputs = 0;
const input = () => `01KDVDNAZ9GMVY4WV00000${String((inputs += 1)).padStart(4, "0")}`;

// A workspace named harbor with count sessions. Without pico/unread a finished run leaves no mark, so only a
// session that asks or runs has one, unless unread is on.
const start = (ids: ReadonlyArray<string>, unread: boolean) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(
      unread ? "" : `[plugins."@usepico/unread"]\nenabled = false\n`,
    );
    let daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/harbor`;
    yield* makeDirectory(project);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "harbor",
      projects: [project],
    })) as { readonly id: string };
    const make = (session: string) =>
      Effect.gen(function* () {
        yield* script("pico/loop/create", { id: session, cwd: project, model });
        yield* script("pico/workspaces/open", { workspace, session });
      });
    for (const id of ids) yield* make(id);
    const send = (session: string, text: string) =>
      script("pico/loop/send", { session, id: input(), text });
    const restartDaemon = Effect.gen(function* () {
      yield* daemon.stop;
      daemon = yield* startDaemon(home);
    });
    return { home, script, send, make, restartDaemon };
  });

const openWindow = (home: string, userData?: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: userData ?? (yield* tempDir),
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* shownOnLinux(window);
    // The window shows the sidebar it had when it last ran on this user data.
    const there = yield* promise(() =>
      treeOf(window)
        .locator("section")
        .first()
        .waitFor({ timeout: 5000 })
        .then(
          () => true,
          () => false,
        ),
    );
    if (!there) yield* pickSidebar(window, "Sessions");
    yield* promise(() => treeOf(window).locator("section").first().waitFor());
    yield* pointerAway(window, treeOf(window));
    return window;
  });

const drawn = (window: Window) =>
  promise(() =>
    treeOf(window)
      .locator("li > div > button[data-session]")
      .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("data-session") ?? "")),
  );
const drawnCount = (window: Window, count: number) =>
  settled(drawn(window), (ids) => ids.length === count, "30 seconds");
const moreOf = (window: Window) =>
  promise(() =>
    treeOf(window)
      .locator("button[data-more]")
      .first()
      .textContent({ timeout: 1000 })
      .catch(() => null),
  );
const heading = (window: Window) => treeOf(window).locator("h2 button").first();
const spoken = (window: Window) =>
  promise(() =>
    heading(window).evaluate((button) => {
      const copy = button.cloneNode(true) as Element;
      copy.querySelectorAll("[aria-hidden]").forEach((each) => each.remove());
      return copy.textContent;
    }),
  );
const markOf = (window: Window, session: string) =>
  promise(() =>
    window.page
      .locator(`nav[aria-label="Sessions"] [title$="${session}"] > button`)
      .first()
      .getAttribute("data-mark", { timeout: 1000 })
      .catch(() => "absent"),
  );

// Records the rows drawn, and the row under the pointer, at each change of the list.
const record = (window: Window) =>
  promise(() =>
    window.page.evaluate(() => {
      const log: Array<{ ids: string; under: string | null; at?: number; label?: string }> = [];
      Object.assign(globalThis, { rowsLog: log });
      const nav = document.querySelector('nav[aria-label="Sessions"]');
      if (nav === null) throw new Error("no tree");
      let last = "";
      const point = { x: 0, y: 0 };
      addEventListener(
        "pointermove",
        (move) =>
          Object.assign(point, {
            x: (move as PointerEvent).clientX,
            y: (move as PointerEvent).clientY,
          }),
        true,
      );
      const sample = () => {
        const ids = [...nav.querySelectorAll("li > div > button[data-session]")]
          .map((b) => b.getAttribute("data-session"))
          .join(",");
        const under =
          document
            .elementFromPoint(point.x, point.y)
            ?.closest("li")
            ?.querySelector("button[data-session]")
            ?.getAttribute("data-session") ?? null;
        const key = `${ids}|${under}`;
        if (key !== last) {
          last = key;
          log.push({ ids, under, at: Math.round(performance.now()) });
        }
      };
      new MutationObserver(sample).observe(nav, {
        childList: true,
        subtree: true,
        attributes: true,
      });
      sample();
    }),
  );
type LogEntry = { ids: string; under: string | null; at?: number; label?: string };

const mark = (window: Window, label: string) =>
  promise(() =>
    window.page.evaluate((text) => {
      (globalThis as unknown as { rowsLog: Array<unknown> }).rowsLog.push({
        label: text,
        at: Math.round(performance.now()),
      });
    }, label),
  );

const rowsLog = (window: Window) =>
  promise(() =>
    window.page.evaluate(() => (globalThis as unknown as { rowsLog: Array<LogEntry> }).rowsLog),
  );

// Waits until the rows stay as they are for 3 seconds, as runs that end late move them.
const stable = (window: Window) =>
  Effect.gen(function* () {
    let last = (yield* drawn(window)).join();
    for (let tries = 0; tries < 20; tries++) {
      yield* promise(() => window.page.waitForTimeout(3000));
      const now = (yield* drawn(window)).join();
      if (now === last) return;
      last = now;
    }
    return yield* Effect.die("the rows never settled");
  });

const idle = (window: Window, ms = 1500) => promise(() => window.page.waitForTimeout(ms));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a group of many sessions in the desktop window", (it) => {
  it.effect(
    "draws five and Show 7 more, opens to all and back, collapses with the count of each mark, and stays collapsed after the window and the daemon start again",
    () =>
      Effect.gen(function* () {
        const marked = [0, 1, 2, 3].map(idOf);
        const now = yield* Clock.currentTimeMillis;
        const quiet = [0, 1, 2, 3, 4, 5, 6, 7].map((n) => idAt(now + 3_600_000, n));
        const { home, send, restartDaemon } = yield* start([...marked, ...quiet], true);
        const userData = yield* tempDir;
        let window = yield* openWindow(home.home, userData);
        yield* drawnCount(window, 5);
        expect(yield* moreOf(window)).toBe("Show 7 more");
        yield* promise(() => treeOf(window).getByRole("button", { name: "Show 7 more" }).click());
        yield* drawnCount(window, 12);
        expect(yield* moreOf(window)).toBe("Show less");
        yield* promise(() => treeOf(window).getByRole("button", { name: "Show less" }).click());
        yield* drawnCount(window, 5);
        yield* pointerAway(window, treeOf(window));

        const [asks, fails, read1, read2] = marked as [string, string, string, string];
        yield* send(asks, asking(question));
        yield* send(fails, failing("down"));
        yield* send(read1, saying("one"));
        yield* send(read2, saying("two"));
        yield* settled(
          Effect.all([
            markOf(window, asks),
            markOf(window, fails),
            markOf(window, read1),
            markOf(window, read2),
          ]),
          (marks) => marks.join() === "needs you,failed,unread,unread",
          "60 seconds",
        );
        yield* drawnCount(window, 9);
        expect(yield* moreOf(window)).toBe("Show 3 more");

        yield* promise(() => heading(window).click());
        yield* pointerAway(window, treeOf(window));
        yield* drawnCount(window, 0);
        expect(yield* promise(() => heading(window).getAttribute("aria-expanded"))).toBe("false");
        expect(yield* spoken(window)).toBe("harbor 1 Needs you 1 Failed 2 Unread");
        const counts = yield* promise(() =>
          heading(window)
            .locator("[aria-hidden]")
            .evaluateAll((all) => all.map((each) => each.textContent)),
        );
        expect(counts).toStrictEqual(["", "?", "", "2"]);

        yield* quit(window);
        window = yield* openWindow(home.home, userData);
        yield* promise(() => heading(window).waitFor());
        expect(yield* promise(() => heading(window).getAttribute("aria-expanded"))).toBe("false");
        yield* restartDaemon;
        yield* idle(window, 4000);
        expect(yield* promise(() => heading(window).getAttribute("aria-expanded"))).toBe("false");
        expect(yield* spoken(window)).toBe("harbor 1 Needs you 1 Failed 2 Unread");
        yield* promise(() => heading(window).click());
        yield* drawnCount(window, 9);
        yield* quit(window);
      }).pipe(Effect.scoped),
    360_000,
  );

  it.effect(
    "holds the set of drawn rows while the pointer is on the list, and applies what the user does at once",
    () =>
      Effect.gen(function* () {
        const all = Array.from({ length: 12 }, (_, n) => idOf(n));
        const { home, send, script, make } = yield* start(all, false);
        const window = yield* openWindow(home.home);
        const [asked, ...others] = all as [string, ...Array<string>];
        // One session beyond the fifth that needs the user, then five sessions with newer messages.
        yield* send(asked, holding("long"));
        yield* settled(markOf(window, asked), (mark) => mark === "running", "60 seconds");
        for (const session of others.slice(0, 5)) yield* send(session, "x");
        yield* settled(
          drawn(window),
          (ids) => ids.length === 6 && ids.includes(asked),
          "60 seconds",
        );
        const before = yield* drawn(window);
        expect(before).toContain(asked);
        expect(yield* moreOf(window)).toBe("Show 6 more");
        const [f0, f1] = others.slice(5) as [string, string];

        yield* record(window);
        const row = treeOf(window).locator(`li:has(button[data-session="${before[2]}"])`);
        yield* promise(() => row.hover());
        yield* mark(window, "hover");

        // A folded row that gets a mark, or climbs into the first five, is not taken in.
        yield* send(f0, asking(question));
        yield* mark(window, "sent f0 f1");
        yield* send(f1, "climb");
        yield* idle(window, 3000);
        expect(yield* drawn(window)).toStrictEqual(before);
        // A drawn row whose mark clears stays.
        yield* script("pico/loop/interrupt", { session: asked });
        yield* mark(window, "interrupt");
        yield* settled(markOf(window, asked), (mark) => mark !== "running", "30 seconds");
        yield* idle(window, 1500);
        expect(yield* drawn(window)).toStrictEqual(before);
        expect(yield* moreOf(window)).toBe("Show 6 more");

        const log = yield* rowsLog(window);
        const held = log
          .slice(log.findIndex((entry) => entry.label === "hover"))
          .flatMap((entry) => (entry.ids === undefined ? [] : [entry]));
        const unders = new Set(held.map(({ under }) => under).filter((each) => each !== null));
        expect(unders).toStrictEqual(new Set([before[2]]));
        expect([...new Set(held.map(({ ids }) => ids))]).toStrictEqual([before.join(",")]);

        // A session that is new to pico appears at once, and the row it pushes to sixth place stays.
        yield* make(idAt((yield* Clock.currentTimeMillis) + 3_600_000, 0));
        yield* drawnCount(window, 7);
        expect(yield* drawn(window)).toHaveLength(7);

        // A click on the button acts at once.
        yield* promise(() => treeOf(window).locator("button[data-more]").click());
        yield* drawnCount(window, 13);
        yield* promise(() => treeOf(window).locator("button[data-more]").click());
        yield* settled(drawn(window), (ids) => ids.length < 13);
        // The pointer leaves and the list settles on the rule.
        yield* pointerAway(window, treeOf(window));
        yield* settled(drawn(window), (ids) => ids.includes(f0), "30 seconds");
        yield* quit(window);
      }).pipe(Effect.scoped),
    360_000,
  );

  it.effect(
    "shows a pill for a session that needs the user and is out of view, which scrolls to it and gives it the focus, from the keyboard too",
    () =>
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        const first = Array.from({ length: 20 }, (_, n) => idAt(now + 3_600_000, n));
        const asking2 = [idOf(0), idOf(1)];
        const last = Array.from({ length: 18 }, (_, n) => idOf(n + 2));
        const { home, send } = yield* start([...first, ...asking2, ...last], false);
        const window = yield* openWindow(home.home);
        const { page } = window;
        yield* send(idOf(0), asking(question));
        yield* settled(markOf(window, idOf(0)), (mark) => mark === "needs you", "60 seconds");
        yield* promise(() =>
          treeOf(window)
            .getByRole("button", { name: /^Show \d+ more$/ })
            .click(),
        );
        yield* pointerAway(window, treeOf(window));
        const pill = treeOf(window).locator("button[data-pill]");
        yield* promise(() => pill.waitFor({ timeout: 10_000 }));
        expect(yield* promise(() => pill.textContent())).toContain("Needs you");
        expect(yield* promise(() => pill.getAttribute("data-pill"))).toBe("down");

        // Inside the list, which makes the hold, and clear of the last row at the end of the list.
        const geometry = () =>
          promise(() =>
            page.evaluate(() => {
              const list =
                document.querySelector('nav[aria-label="Sessions"] section')?.parentElement ??
                document.body;
              const pill = document.querySelector("button[data-pill]");
              const rows = [...document.querySelectorAll('nav[aria-label="Sessions"] li')];
              const last = rows.at(-1)?.getBoundingClientRect();
              const box = pill?.getBoundingClientRect();
              return {
                inside: list.contains(pill),
                scrollable: list.scrollHeight > list.clientHeight,
                overlap:
                  last !== undefined &&
                  box !== undefined &&
                  last.bottom > box.top &&
                  last.top < box.bottom,
                visible: box !== undefined && box.bottom <= list.getBoundingClientRect().bottom,
              };
            }),
          );
        const before = yield* geometry();
        expect(before).toMatchObject({ inside: true, scrollable: true, visible: true });

        // The pointer on the pill is on the list: nothing moves.
        yield* promise(() => pill.hover());
        yield* send(idOf(10), "x");
        yield* idle(window, 2500);
        expect(yield* promise(() => pill.isVisible())).toBe(true);

        // A press scrolls to the row and the focus goes to it.
        yield* promise(() => pill.click());
        yield* settled(
          promise(() => pill.count()),
          (count) => count === 0,
          "10 seconds",
        );
        expect(
          yield* promise(() =>
            page.evaluate(() => document.activeElement?.getAttribute("data-session")),
          ),
        ).toBe(idOf(0));

        // From the bottom of the list the same row is above.
        yield* pointerAway(window, treeOf(window));
        yield* promise(() =>
          page.evaluate(() => {
            const list = document.querySelector(
              'nav[aria-label="Sessions"] section',
            )?.parentElement;
            list?.scrollTo({ top: list.scrollHeight });
          }),
        );
        yield* promise(() => pill.waitFor({ timeout: 10_000 }));
        expect(yield* promise(() => pill.getAttribute("data-pill"))).toBe("up");
        const atEnd = yield* geometry();
        expect(atEnd).toMatchObject({ overlap: false });

        // From the keyboard: Enter on the pill brings the row in and the focus follows it.
        yield* promise(() => pill.focus());
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          promise(() => pill.count()),
          (count) => count === 0,
          "10 seconds",
        );
        expect(
          yield* promise(() =>
            page.evaluate(() => document.activeElement?.getAttribute("data-session")),
          ),
        ).toBe(idOf(0));

        // The current session is not counted, and "2 need you" says two.
        yield* send(idOf(1), asking(question));
        yield* settled(markOf(window, idOf(1)), (mark) => mark === "needs you", "60 seconds");
        yield* promise(() =>
          page.evaluate(() => {
            const list = document.querySelector(
              'nav[aria-label="Sessions"] section',
            )?.parentElement;
            list?.scrollTo({ top: 0 });
          }),
        );
        yield* settled(
          promise(() => pill.textContent().catch(() => "")),
          (text) => text?.includes("2 need you") === true,
          "10 seconds",
        );
        yield* quit(window);
      }).pipe(Effect.scoped),
    360_000,
  );

  it.effect(
    "folds, opens and shows more from the keyboard without losing the focus, and keeps a focused row that would be folded",
    () =>
      Effect.gen(function* () {
        const all = Array.from({ length: 12 }, (_, n) => idOf(n));
        const { home, send, script } = yield* start(all, false);
        const window = yield* openWindow(home.home);
        const { page } = window;
        const [asked, ...others] = all as [string, ...Array<string>];
        yield* send(asked, holding("long"));
        yield* settled(markOf(window, asked), (mark) => mark === "running", "60 seconds");
        for (const session of others.slice(0, 5)) yield* send(session, "x");
        yield* settled(
          drawn(window),
          (ids) => ids.length === 6 && ids.includes(asked),
          "60 seconds",
        );
        yield* stable(window);
        const active = () =>
          promise(() =>
            page.evaluate(() => {
              const element = document.activeElement;
              return (
                element?.getAttribute("data-session") ??
                element?.getAttribute("data-more") ??
                element?.tagName ??
                null
              );
            }),
          );

        // The heading is a button with a state, in the one tab stop of its group.
        const fold = heading(window);
        yield* promise(() => fold.focus());
        expect(yield* promise(() => fold.getAttribute("aria-expanded"))).toBe("true");
        yield* promise(() => page.keyboard.press("Enter"));
        yield* drawnCount(window, 0);
        expect(yield* promise(() => fold.getAttribute("aria-expanded"))).toBe("false");
        expect(
          yield* promise(() => fold.evaluate((button) => button === document.activeElement)),
        ).toBe(true);
        yield* promise(() => page.keyboard.press("Space"));
        yield* drawnCount(window, 6);
        expect(
          yield* promise(() => fold.evaluate((button) => button === document.activeElement)),
        ).toBe(true);
        expect(
          yield* promise(() => treeOf(window).locator("h2 [tabindex]:not(button)").count()),
        ).toBe(0);

        // The button of the rest keeps its element and the focus when it turns into Show less and back.
        const more = treeOf(window).locator("button[data-more]");
        yield* promise(() => more.focus());
        yield* promise(() => page.keyboard.press("Enter"));
        yield* drawnCount(window, 12);
        expect(yield* promise(() => more.textContent())).toBe("Show less");
        yield* promise(() => page.keyboard.press("Enter"));
        yield* drawnCount(window, 6);
        expect(
          yield* promise(() => more.evaluate((button) => button === document.activeElement)),
        ).toBe(true);

        // A row that loses its mark stays while it has the focus, and goes when the focus does.
        const row = treeOf(window).locator(`[title$="${asked}"] > button`);
        yield* promise(() => row.focus());
        yield* script("pico/loop/interrupt", { session: asked });
        yield* settled(markOf(window, asked), (mark) => mark !== "running", "30 seconds");
        yield* idle(window, 1500);
        expect(yield* drawn(window)).toContain(asked);
        expect(yield* active()).toBe(asked);
        yield* promise(() => page.keyboard.press("Tab"));
        yield* promise(() => page.keyboard.press("Tab"));
        yield* settled(drawn(window), (ids) => !ids.includes(asked));
        yield* quit(window);
      }).pipe(Effect.scoped),
    360_000,
  );

  it.effect(
    "folds on a tap, opens the menu on a long press without folding, and keeps the 44 px targets on a touch screen",
    () =>
      Effect.gen(function* () {
        const all = Array.from({ length: 8 }, (_, n) => idOf(n));
        const { home } = yield* start(all, false);
        const window = yield* openWindow(home.home);
        const { page } = window;
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        const centre = () =>
          promise(async () => {
            const box = await heading(window).boundingBox();
            if (box === null) throw new Error("no heading");
            return [{ x: box.x + box.width / 2, y: box.y + box.height / 2 }];
          });
        const touch = (
          type: "touchStart" | "touchEnd",
          points: ReadonlyArray<{ x: number; y: number }>,
        ) =>
          promise(() => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: [...points] }));
        const sizes = yield* promise(() =>
          treeOf(window).evaluate((tree) => ({
            heading: tree.querySelector("h2 button")?.getBoundingClientRect().height,
            row: tree.querySelector("li > div > button[data-session]")?.getBoundingClientRect()
              .height,
            more: tree.querySelector("button[data-more]")?.getBoundingClientRect().height,
          })),
        );
        expect(sizes).toStrictEqual({ heading: 44, row: 44, more: 44 });

        yield* touch("touchStart", yield* centre());
        yield* touch("touchEnd", []);
        yield* drawnCount(window, 0);
        expect(yield* promise(() => heading(window).getAttribute("aria-expanded"))).toBe("false");

        yield* touch("touchStart", yield* centre());
        yield* idle(window, 1200);
        yield* promise(() => page.getByRole("menu").waitFor({ timeout: 5000 }));
        yield* touch("touchEnd", []);
        yield* idle(window, 600);
        expect(yield* promise(() => heading(window).getAttribute("aria-expanded"))).toBe("false");
        expect(yield* promise(() => page.getByRole("menu").isVisible())).toBe(true);
        yield* quit(window);
      }).pipe(Effect.scoped),
    360_000,
  );

  it.effect(
    "keeps a long workspace name and the counts of a collapsed group inside the list at 200 and 256 px",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(`[plugins."@usepico/unread"]\nenabled = false\n`);
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/harbor`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "A workspace with a name that is much too long to fit in a sidebar",
          projects: [project],
        })) as { readonly id: string };
        const ids = Array.from({ length: 8 }, (_, n) => idOf(n));
        for (const id of ids) {
          yield* script("pico/loop/create", { id, cwd: project, model });
          yield* script("pico/workspaces/open", { workspace, session: id });
        }
        const send = (session: string, text: string) =>
          script("pico/loop/send", { session, id: input(), text });
        yield* send(ids[0] as string, asking(question));
        yield* send(ids[1] as string, holding("long"));
        const window = yield* openWindow(home.home);
        yield* settled(
          markOf(window, ids[1] as string),
          (mark) => mark === "running",
          "60 seconds",
        );
        yield* pointerAway(window, treeOf(window));
        yield* promise(() => heading(window).click());
        yield* pointerAway(window, treeOf(window));
        yield* drawnCount(window, 0);
        for (const width of [200, 256]) {
          const fit = yield* promise(() =>
            treeOf(window).evaluate((tree, width) => {
              (tree as HTMLElement).style.width = `${width}px`;
              const list = tree.querySelector("section")?.parentElement;
              const button = tree.querySelector("h2 button");
              const counts = button?.lastElementChild?.getBoundingClientRect();
              const box = list?.getBoundingClientRect();
              const name = button?.querySelector("span")?.getBoundingClientRect();
              return {
                sideways: (list?.scrollWidth ?? 0) > (list?.clientWidth ?? 0),
                countsInside:
                  counts !== undefined && box !== undefined && counts.right <= box.right,
                nameBeforeCounts:
                  name !== undefined && counts !== undefined && name.right <= counts.left,
              };
            }, width),
          );
          expect(fit).toStrictEqual({
            sideways: false,
            countsInside: true,
            nameBeforeCounts: true,
          });
        }
        yield* quit(window);
      }).pipe(Effect.scoped),
    360_000,
  );
});
