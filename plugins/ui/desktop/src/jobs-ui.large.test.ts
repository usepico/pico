import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { openFromTree, panels, promise, resize, settled, shownIn } from "../test/layout-window.ts";
import { asking, FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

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
  const daemon = yield* startDaemon(home);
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
  const sent = frames(window);
  yield* promise(() => window.page.reload());
  yield* settled(panels(window), (shown) => shown.length === 1);
  yield* openFromTree(window, s1);
  yield* resize(window, 1500, 900);
  const tray = window.page.locator('section[aria-label="Running jobs"]');
  return { home, daemon, script, project, window, tray, sent };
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
        const row = (name: string) => tray.getByRole("button", { name });
        yield* promise(() => row(shellTitle).waitFor({ timeout: 90_000 }));
        const { session: child } = (yield* script("pico/sessions/spawn", {
          prompt: "tool: sleep 28; echo reviewed",
          cwd: project,
          session: s1,
          title: childTitle,
        })) as { readonly session: string };
        yield* script("pico/automation-tools/start", {
          automation,
          payload: { repo: "acme/shop", pr: 7 },
          session: s1,
        });
        yield* promise(() => row(childTitle).waitFor({ timeout: 20_000 }));
        yield* promise(() => row(automation).waitFor());
        const names = yield* promise(() => tray.locator("button b").allInnerTexts());
        expect(names).toStrictEqual([shellTitle, childTitle, automation]);

        yield* promise(() => row(childTitle).click());
        const conversation = page.locator(`section[aria-label="Session ${child}"]`);
        yield* promise(() => conversation.waitFor());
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

        expect(sent.filter((each) => each.includes("pico/shell/tail"))).toStrictEqual([]);

        yield* promise(() => row(shellTitle).click());
        yield* promise(() => tray.getByText("progress 100").waitFor({ timeout: 10_000 }));
        expect(yield* promise(() => tray.locator("code").innerText())).toContain("until [ -e go ]");
        const output = tray.locator('[aria-label="Latest output"]');
        expect(yield* promise(() => output.locator("p").allInnerTexts())).toStrictEqual([
          "green",
          "progress 100%",
        ]);
        expect(sent.filter((each) => each.includes("pico/shell/tail"))).toHaveLength(1);
        yield* writeFile(`${project}/go`, "");
        yield* promise(() => tray.getByText("late", { exact: true }).waitFor({ timeout: 2_500 }));

        yield* promise(() => row(shellTitle).click());
        yield* promise(() =>
          tray.getByText("late", { exact: true }).waitFor({ state: "detached" }),
        );

        yield* promise(() => row(automation).click());
        yield* promise(() => page.getByRole("heading", { name: "acme/shop#7" }).waitFor());
        yield* promise(() => page.getByText("the checks run").waitFor({ timeout: 20_000 }));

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
    480_000,
  );

  it.effect(
    "goes on with the newest lines of an open shell row when the link to pico drops and comes back",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script, project, window, tray } = yield* start;
        yield* Effect.forkChild(
          script("pico/shell/run", {
            command: 'i=0; while :; do i=$((i + 1)); echo "tick $i"; sleep 1; done',
            title: shellTitle,
            cwd: project,
            session: s1,
          }),
        );
        const row = tray.getByRole("button", { name: shellTitle });
        yield* promise(() => row.waitFor({ timeout: 90_000 }));
        yield* promise(() => row.click());
        const last = () =>
          promise(async () => {
            const lines = await tray.locator('[aria-label="Latest output"] p').allInnerTexts();
            return Number(lines.at(-1)?.replace("tick ", "") ?? 0);
          });
        yield* settled(last(), (n) => n >= 3, "20 seconds");
        yield* daemon.stop;
        const before = yield* last();
        yield* startDaemon(home);
        yield* settled(last(), (n) => n > before + 3, "60 seconds");
        yield* promise(() => row.click());
        yield* promise(() =>
          tray.getByRole("button", { name: "Stop" }).waitFor({ state: "detached" }),
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "stands above a question of pico/ask in the same place, and both work by keyboard with the message editor",
    () =>
      Effect.gen(function* () {
        const { script, window, tray } = yield* start;
        const { page } = window;
        yield* script("pico/automation-tools/start", {
          automation,
          payload: { repo: "acme/shop", pr: 7 },
          session: s1,
        });
        yield* script("pico/loop/send", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WV0000000A1",
          text: asking([
            {
              question: "Which model reviews commands?",
              options: [{ label: "The cheap one" }, { label: "The session's" }],
            },
          ]),
        });
        const card = page.locator("[data-ask-card]");
        yield* promise(() => card.waitFor({ timeout: 30_000 }));
        const row = tray.getByRole("button", { name: automation });
        yield* promise(() => row.waitFor());
        expect(yield* promise(() => page.locator("[data-message-field]").count())).toBe(0);
        yield* promise(() => row.focus());
        yield* promise(() => row.press("Enter"));
        yield* promise(() => page.getByRole("heading", { name: "acme/shop#7" }).waitFor());
        yield* promise(() => card.getByRole("radio", { name: /The cheap one/u }).focus());
        yield* promise(() => page.keyboard.press("Space"));
        yield* promise(() =>
          card.getByRole("button", { name: "Send", exact: true }).press("Enter"),
        );
        yield* promise(() =>
          page.locator("[data-message-field]").first().waitFor({ timeout: 20_000 }),
        );
        expect(yield* promise(() => card.count())).toBe(0);
        expect(yield* promise(() => row.count())).toBe(1);
      }).pipe(Effect.scoped),
    300_000,
  );
});
