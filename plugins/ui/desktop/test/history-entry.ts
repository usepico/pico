// A home with a workspace and sessions for the History entry of the Sessions sidebar, whose daemon the test
// can stop and start again, and what a person sees of the entry.
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, shownOnLinux, type Window } from "./electron.ts";
import { pickSidebar, promise } from "./layout-window.ts";
import { picoHomeWith, scriptOn, startDaemon } from "./pico.ts";
import { treeOf } from "./session-menus.ts";
import { idAt, model } from "./session-folding.ts";
import { type Files, written } from "./user-plugins.ts";

const sessionIds = (count: number) =>
  Array.from({ length: count }, (_, at) => idAt(1_700_000_000_000 + at * 60_000, 0));

export const homeWithSessions = (
  count: number,
  {
    toml = "",
    plugins = {},
  }: { readonly toml?: string; readonly plugins?: Record<string, Files> } = {},
) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(`[plugins."@usepico/unread"]\nenabled = false\n${toml}`);
    for (const [folder, files] of Object.entries(plugins)) yield* written(home.home, folder, files);
    let daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/harbor`;
    yield* makeDirectory(project);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "harbor",
      projects: [project],
    })) as { readonly id: string };
    const ids = sessionIds(count);
    for (const [at, id] of ids.entries()) {
      yield* script("pico/loop/create", { id, cwd: project, model });
      yield* script("pico/workspaces/open", { workspace, session: id });
      yield* script("pico/titles/set", {
        session: id,
        title: `Session ${String(at + 1).padStart(2, "0")}`,
      });
    }
    // Writes pico.toml for the next daemon.
    const restartWith = (next: string) =>
      Effect.gen(function* () {
        yield* daemon.stop;
        yield* writeFile(
          `${home.home}/user/pico.toml`,
          `[plugins."@usepico/unread"]\nenabled = false\n${next}`,
        );
        daemon = yield* startDaemon(home);
      });
    const stop = Effect.suspend(() => daemon.stop);
    return { home, script, ids, restartWith, stop };
  });

export const openSidebar = (home: string, userData?: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: userData ?? (yield* tempDir),
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* shownOnLinux(window);
    yield* pickSidebar(window, "Sessions");
    return window;
  });

export const entryOf = (window: Window) =>
  treeOf(window).getByRole("button", { name: "History", exact: true });

export const boxOf = (locator: ReturnType<typeof entryOf>) =>
  promise(async () => {
    const box = await locator.boundingBox();
    if (box === null) throw new Error("not shown");
    return box;
  });
