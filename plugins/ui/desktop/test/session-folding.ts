import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, shownOnLinux, type Window } from "./electron.ts";
import { pickSidebar, promise, settled } from "./layout-window.ts";
import { picoHomeWith, scriptOn, startDaemon } from "./pico.ts";
import { pointerAway, treeOf } from "./session-menus.ts";
import { type Files, written } from "./user-plugins.ts";

export const model = { provider: "anthropic", model: "claude-fable-5" };
export const question = [{ question: "Which name?", options: [{ label: "Maple" }] }];
export const idOf = (n: number) => `01KDVDNA006WS0A7AS7VS1T4F${"0123456789ABCDEFGHJK"[n]}`;

const crockford = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
// A session id whose creation time is ms: a session with no message sorts by it, above one that has a message from before.
export const idAt = (ms: number, n: number) => {
  let time = "";
  for (let rest = ms, at = 0; at < 10; at++, rest = Math.floor(rest / 32))
    time = crockford[rest % 32] + time;
  return `${time}${"0".repeat(14)}${crockford[n]}0`;
};

let inputs = 0;
export const input = () => `01KDVDNAZ9GMVY4WV00000${String((inputs += 1)).padStart(4, "0")}`;

// A workspace named harbor with count sessions. Without pico/unread a finished run leaves no mark, so only a
// session that asks or runs has one, unless unread is on.
export const start = (ids: ReadonlyArray<string>, unread: boolean, plugin?: Files) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(
      unread ? "" : `[plugins."@usepico/unread"]\nenabled = false\n`,
    );
    if (plugin !== undefined) yield* written(home.home, "needs", plugin);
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

export const openWindow = (home: string, userData?: string, deviceHome?: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: userData ?? (yield* tempDir),
      args: ["--home", home],
      env: envWith(deviceHome ?? (yield* tempDir)),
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

export const drawn = (window: Window) =>
  promise(() =>
    treeOf(window)
      .locator("li > div > button[data-session]")
      .evaluateAll((buttons) => buttons.map((b) => b.getAttribute("data-session") ?? "")),
  );
export const drawnCount = (window: Window, count: number) =>
  settled(drawn(window), (ids) => ids.length === count, "30 seconds");
export const moreOf = (window: Window) =>
  promise(() =>
    treeOf(window)
      .locator("button[data-more]")
      .first()
      .textContent({ timeout: 1000 })
      .catch(() => null),
  );
export const heading = (window: Window) => treeOf(window).locator("h2 button").first();
export const spoken = (window: Window) =>
  promise(() =>
    heading(window).evaluate((button) => {
      const copy = button.cloneNode(true) as Element;
      copy.querySelectorAll("[aria-hidden]").forEach((each) => each.remove());
      return copy.textContent;
    }),
  );
export const markOf = (window: Window, session: string) =>
  promise(() =>
    window.page
      .locator(`nav[aria-label="Sessions"] [title$="${session}"] > button`)
      .first()
      .getAttribute("data-mark", { timeout: 1000 })
      .catch(() => "absent"),
  );

// Records the rows drawn, and the row under the pointer, at each change of the list.
export const record = (window: Window) =>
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
export type LogEntry = { ids: string; under: string | null; at?: number; label?: string };

export const mark = (window: Window, label: string) =>
  promise(() =>
    window.page.evaluate((text) => {
      (globalThis as unknown as { rowsLog: Array<unknown> }).rowsLog.push({
        label: text,
        at: Math.round(performance.now()),
      });
    }, label),
  );

export const rowsLog = (window: Window) =>
  promise(() =>
    window.page.evaluate(() => (globalThis as unknown as { rowsLog: Array<LogEntry> }).rowsLog),
  );

// Waits until the rows stay as they are for 3 seconds, as runs that end late move them.
export const stable = (window: Window) =>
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

export const idle = (window: Window, ms = 1500) => promise(() => window.page.waitForTimeout(ms));
