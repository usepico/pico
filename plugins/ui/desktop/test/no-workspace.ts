// A home with the workspace harbor, three sessions in it, a session made with only pico/loop/create, and one in
// the archived workspace attic, all with "cache" in the titles of the last two; and a window on it.
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, type Window } from "./electron.ts";
import { pickSidebar, promise, settled } from "./layout-window.ts";
import { homeWithSessions } from "./palette-home.ts";
import { pointerAway, treeOf } from "./session-menus.ts";
import { idAt, input } from "./session-folding.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };

export const cache = [idAt(1_700_000_000_000, 1), "Cache notes"] as const;
export const attic = ["01KDVDNA006WS0A7AS7VS1T4N2", "Clear the attic cache"] as const;
// Newer than cache, so that it is listed first until cache gets a message.
export const tide = [idAt(1_700_000_100_000, 3), "Tide notes"] as const;

export const homeWithNoWorkspace = Effect.gen(function* () {
  const made = yield* homeWithSessions();
  const { script } = made;
  yield* script("pico/loop/create", { id: cache[0], cwd: made.home.dir, model });
  yield* script("pico/titles/set", { session: cache[0], title: cache[1] });
  yield* script("pico/loop/create", { id: tide[0], cwd: made.home.dir, model });
  yield* script("pico/titles/set", { session: tide[0], title: tide[1] });
  const closed = (yield* script("pico/workspaces/create", {
    name: "attic",
    projects: [`${made.home.dir}/attic`],
  })) as { readonly id: string };
  yield* script("pico/loop/create", { id: attic[0], cwd: made.home.dir, model });
  yield* script("pico/workspaces/open", { workspace: closed.id, session: attic[0] });
  yield* script("pico/titles/set", { session: attic[0], title: attic[1] });
  yield* script("pico/workspaces/patch", { id: closed.id, archived: true });
  const send = (session: string, text: string) =>
    script("pico/loop/send", { session, id: input(), text });
  return { ...made, send };
});

// The window, with PICO_TEST_FRAMES when frames is true, on the Sessions sidebar.
export const openedOn = (home: string, frames = false, userData?: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: userData ?? (yield* tempDir),
      args: ["--home", home],
      env: { ...envWith(yield* tempDir), ...(frames ? { PICO_TEST_FRAMES: "1" } : {}) },
    });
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

// Every frame that drew a row, from the first, as its groups with their rows.
export const drawnFrames = (window: Window) =>
  Effect.map(window.pageFrames, (frames) =>
    frames
      .map((run) => JSON.parse(run.sessions) as Array<Array<string>>)
      .filter((groups) => groups.some(([, ...rows]) => rows.length > 0)),
  );

export const settledGroups = (window: Window, titles: ReadonlyArray<string>) =>
  settled(
    promise(() =>
      treeOf(window)
        .locator("section")
        .evaluateAll((all) => all.map((section) => section.getAttribute("aria-label") ?? "")),
    ),
    (now) => now.join("|") === titles.join("|"),
    "30 seconds",
  );

// A home with the workspace harbor and `count` sessions in no workspace, none with a message, the n-th newest.
export const homeWithMany = (count: number) =>
  Effect.gen(function* () {
    const made = yield* homeWithSessions();
    const ids = Array.from({ length: count }, (_, n) => idAt(1_700_000_000_000 + n * 1000, n % 32));
    for (const [n, id] of ids.entries()) {
      yield* made.script("pico/loop/create", { id, cwd: made.home.dir, model });
      yield* made.script("pico/titles/set", { session: id, title: `Loose ${n}` });
    }
    return { ...made, ids };
  });
