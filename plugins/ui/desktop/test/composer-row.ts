import * as Effect from "effect/Effect";
import type { Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "./electron.ts";
import { openFromTree, panels, promise, settled } from "./layout-window.ts";
import { type PluginList, picoHomeWith, scriptOn, startDaemon } from "./pico.ts";
import { written, type Files } from "./user-plugins.ts";

export const [s1, s2, s3] = [
  "01KDVDNA006WS0A7AS7VS1T4S1",
  "01KDVDNA006WS0A7AS7VS1T4S2",
  "01KDVDNA006WS0A7AS7VS1T4S3",
];
const haiku = { provider: "anthropic", model: "claude-haiku-4-5" };

export const enabled = (...folders: ReadonlyArray<string>) =>
  folders.map((folder) => `[plugins."@acme/${folder}"]\nenabled = true\n`).join("\n");

// Opens the window on a session of a workspace, after setting the page's localStorage, which the fixtures read
// when the page loads.
export const opened = (
  toml: string,
  storage: Readonly<Record<string, string>> = {},
  sessions: ReadonlyArray<string> = [s1],
  plugins: Readonly<Record<string, Files>> = {},
  only?: PluginList,
) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(toml, only);
    for (const [folder, files] of Object.entries(plugins)) yield* written(home.home, folder, files);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/harbor`;
    yield* makeDirectory(project);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "harbor",
      projects: [project],
    })) as { readonly id: string };
    for (const session of sessions) {
      yield* script("pico/loop/create", { id: session, cwd: project, model: haiku });
      yield* script("pico/workspaces/open", { workspace, session });
    }
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home.home],
      env: envWith(yield* tempDir),
    });
    const { page } = window;
    yield* settled(panels(window), (shown) => shown.length === 1);
    if (Object.keys(storage).length > 0) {
      yield* promise(() =>
        page.evaluate((all) => {
          for (const [key, value] of Object.entries(all)) localStorage.setItem(key, value);
        }, storage),
      );
      yield* promise(() => page.reload());
      yield* settled(panels(window), (shown) => shown.length === 1);
    }
    yield* openFromTree(window, s1);
    yield* promise(() => page.getByRole("textbox", { name: "Message" }).waitFor());
    return { home, script, window, page, project, daemon };
  });

export const sendName = (page: Page) =>
  page.getByRole("button", { name: /^(Send|Stop|Stopping)$/u });

export const typeMessage = (page: Page, text: string) =>
  Effect.gen(function* () {
    const field = page.getByRole("textbox", { name: "Message" });
    yield* promise(() => field.click());
    yield* promise(() => page.keyboard.type(text));
    yield* settled(
      promise(() => field.innerText()),
      (value) => value.includes(text),
    );
  });

export const pause = (page: Page, ms: number) => promise(() => page.waitForTimeout(ms));

export const rowShape = (page: Page) =>
  page.evaluate(() => {
    const send = [...document.querySelectorAll("form button")].find((each) =>
      /^(Send|Stop|Stopping)$/u.test(each.textContent ?? ""),
    );
    const attach = document.querySelector('input[aria-label="Attach images"]');
    const extra = document.querySelector("[data-live-extra]");
    const form = document.querySelector("form");
    return {
      attach: attach !== null,
      extra: extra !== null,
      sendAtEnd:
        send !== undefined &&
        form !== null &&
        send.getBoundingClientRect().right > form.getBoundingClientRect().right - 40,
    };
  });
