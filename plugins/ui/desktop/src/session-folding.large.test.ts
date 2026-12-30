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
    yield* pickSidebar(window, "Sessions");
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
      const log: Array<{ ids: string; under: string | null }> = [];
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
          log.push({ ids, under });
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
const rowsLog = (window: Window) =>
  promise(() =>
    window.page.evaluate(
      () =>
        (globalThis as unknown as { rowsLog: Array<{ ids: string; under: string | null }> })
          .rowsLog,
    ),
  );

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
        expect(before.at(-1)).toBe(asked);
        expect(yield* moreOf(window)).toBe("Show 6 more");
        const [f0, f1] = others.slice(5) as [string, string];

        yield* record(window);
        const row = treeOf(window).locator(`li:has(button[data-session="${before[2]}"])`);
        yield* promise(() => row.hover());

        // A folded row that gets a mark, or climbs into the first five, is not taken in.
        yield* send(f0, asking(question));
        yield* send(f1, "climb");
        yield* idle(window, 3000);
        expect(yield* drawn(window)).toStrictEqual(before);
        // A drawn row whose mark clears stays.
        yield* script("pico/loop/interrupt", { session: asked });
        yield* settled(markOf(window, asked), (mark) => mark !== "running", "30 seconds");
        yield* idle(window, 1500);
        expect(yield* drawn(window)).toStrictEqual(before);
        expect(yield* moreOf(window)).toBe("Show 6 more");

        // A session that is new to pico appears at once, and the row it pushes to sixth place stays.
        yield* make(idAt((yield* Clock.currentTimeMillis) + 3_600_000, 0));
        yield* drawnCount(window, 7);
        expect(yield* drawn(window)).toHaveLength(7);

        // A click on the button acts at once.
        yield* promise(() => treeOf(window).locator("button[data-more]").click());
        yield* drawnCount(window, 13);
        yield* promise(() => treeOf(window).locator("button[data-more]").click());
        yield* settled(drawn(window), (ids) => ids.length < 13);
        const log = yield* rowsLog(window);
        const unders = new Set(log.map(({ under }) => under).filter((each) => each !== null));
        expect(unders).toStrictEqual(new Set([before[2]]));

        // The pointer leaves and the list settles on the rule.
        yield* pointerAway(window, treeOf(window));
        yield* settled(drawn(window), (ids) => ids.includes(f0), "30 seconds");
        yield* quit(window);
      }).pipe(Effect.scoped),
    360_000,
  );
});
