import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { openFromTree, panels, promise, settled, shownIn } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };
const shellTitle = "Run the slow test suite";
const childTitle = "Review the migration";
const automation = "acme/automations/check";

const frames = (window: { readonly page: import("playwright").Page }) => {
  const sent: Array<string> = [];
  window.page.on("websocket", (socket) =>
    socket.on("framesent", ({ payload }) => {
      for (const [, tag, action] of String(payload).matchAll(
        /"tag":"(Call|Subscribe|Unsubscribe|Interrupt|Cancel)"[^}]*?"action":"([^"]+)"/gu,
      ))
        sent.push(`${tag} ${action}`);
    }),
  );
  return sent;
};

// A command that prints a coloured line and a progress line, waits for the file go, prints one more
// line, and then waits for a stop.
const slow =
  "printf '\\033[32mgreen\\033[0m\\n'; for i in 10 50 100; do printf \"progress $i%%\\r\"; done; echo; until [ -e go ]; do sleep 0.2; done; echo late; sleep 600";

const start = Effect.gen(function* () {
  const home = yield* picoHomeWith('[plugins."@acme/automations"]\nenabled = true\n');
  yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/harbor`;
  yield* makeDirectory(project);
  const { id } = (yield* script("pico/workspaces/create", {
    name: "harbor",
    projects: [project],
  })) as { readonly id: string };
  yield* script("pico/loop/create", { id: s1, cwd: project, model });
  yield* script("pico/workspaces/open", { workspace: id, session: s1 });
  const window = yield* openApp(yield* BuiltApp, {
    userData: yield* tempDir,
    args: ["--home", home.home],
    env: envWith(yield* tempDir),
  });
  yield* settled(panels(window), (shown) => shown.length === 1);
  yield* openFromTree(window, s1);
  const tray = window.page.locator('section[aria-label="Running jobs"]');
  return { home, script, project, window, tray, sent: frames(window) };
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("the jobs tray in the desktop window", (it) => {
  it.effect(
    "shows a shell job, a child session and an automation; loads a shell row only when it is opened; opens the child's conversation and the execution's page; and lets the user type to the child",
    () =>
      Effect.gen(function* () {
        const { script, project, window, tray, sent } = yield* start;
        const { page } = window;
        expect(yield* promise(() => tray.count())).toBe(0);

        const shellJob = yield* Effect.forkChild(
          script("pico/shell/run", { command: slow, title: shellTitle, cwd: project, session: s1 }),
        );
        yield* script("pico/sessions/spawn", {
          prompt: "tool: sleep 25; echo reviewed",
          cwd: project,
          session: s1,
          title: childTitle,
        });
        yield* script("pico/automation-tools/start", {
          automation,
          payload: { repo: "acme/shop", pr: 7 },
          session: s1,
        });
        const row = (name: string) => tray.getByRole("button", { name });
        yield* promise(() => row(childTitle).waitFor({ timeout: 20_000 }));
        yield* promise(() => row(automation).waitFor());
        yield* promise(() => row(shellTitle).waitFor({ timeout: 60_000 }));
        const names = yield* promise(() => tray.locator("button b").allInnerTexts());
        expect(names).toStrictEqual([childTitle, automation, shellTitle].toSorted(() => 0));
        expect(sent.filter((each) => each.includes("pico/shell/tail"))).toStrictEqual([]);

        yield* promise(() => row(shellTitle).click());
        yield* promise(() => tray.getByText("progress 100").waitFor({ timeout: 10_000 }));
        expect(yield* promise(() => tray.locator("code").innerText())).toContain("until [ -e go ]");
        expect(yield* promise(() => tray.innerText())).not.toContain("[32m");
        expect(sent.filter((each) => each.includes("pico/shell/tail"))).toHaveLength(1);
        yield* writeFile(`${project}/go`, "");
        yield* promise(() => tray.getByText("late", { exact: true }).waitFor({ timeout: 2_500 }));

        yield* promise(() => row(shellTitle).click());
        yield* promise(() =>
          tray.getByText("late", { exact: true }).waitFor({ state: "detached" }),
        );

        yield* promise(() => row(automation).click());
        yield* settled(panels(window), (shown) => shown.length === 2);
        const execution = yield* shownIn(window, 1);
        yield* promise(() => execution.getByRole("button", { name: "Stop" }).waitFor());

        yield* promise(() => row(childTitle).click());
        yield* settled(panels(window), (shown) => shown.length === 3);
        const conversation = yield* shownIn(window, 2);
        const field = conversation.getByRole("textbox", { name: "Message" });
        yield* promise(() => field.fill("also check the index"));
        yield* promise(() => field.press("Enter"));
        yield* promise(() => conversation.getByText("also check the index").waitFor());

        yield* promise(() => row(childTitle).waitFor({ state: "detached", timeout: 60_000 }));
        yield* promise(() =>
          page
            .getByText(`"${childTitle}" done (pico/sessions, job `, { exact: false })
            .first()
            .waitFor(),
        );
        yield* promise(() => field.fill("one more thing"));
        yield* promise(() => field.press("Enter"));
        yield* promise(() => row(childTitle).waitFor({ timeout: 20_000 }));

        yield* promise(() => row(shellTitle).click());
        yield* promise(() => tray.getByRole("button", { name: "Stop" }).click());
        yield* promise(() => row(shellTitle).waitFor({ state: "detached", timeout: 10_000 }));
        yield* promise(() =>
          page
            .getByText(`"${shellTitle}" cancelled (pico/shell, job `, { exact: false })
            .first()
            .waitFor(),
        );
        yield* Fiber.interrupt(shellJob);
      }).pipe(Effect.scoped),
  );
});
