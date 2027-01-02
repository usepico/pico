import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import {
  openFromTree,
  panels,
  promise,
  resize,
  resizedTo,
  settled,
} from "../test/layout-window.ts";
import { EndedCommands, endingCommands, stopOf } from "../test/jobs.ts";
import { jobsPlugins } from "../test/plugin-lists.ts";
import {
  asking,
  FirstParty,
  picoHomeWith,
  type PluginList,
  scriptOn,
  startDaemon,
} from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };
const shellTitle = "Run the slow test suite";
const childTitle = "Review the migration";
const automation = "acme/automations/check";

const frames = (window: { readonly page: import("playwright").Page }) => {
  const sent: Array<string> = [];
  const arrived: Array<{ readonly at: number; readonly size: number }> = [];
  window.page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      for (const [, tag, action] of String(payload).matchAll(
        /"tag":"(Call|Subscribe|Unsubscribe|Interrupt|Cancel)"[^}]*?"action":"([^"]+)"/gu,
      ))
        sent.push(`${tag} ${action}`);
    });
    socket.on("framereceived", ({ payload }) => {
      const text = String(payload);
      if (text.includes('"lines"'))
        arrived.push({ at: Number(process.hrtime.bigint() / 1_000_000n), size: text.length });
    });
  });
  return { sent, arrived };
};

// A command that prints a coloured line and a progress line, waits for the file go, prints one more
// line, and then waits for a stop.
const slow =
  "printf '\\033[32mgreen\\033[0m\\n'; for i in 10 50 100; do printf \"progress $i%%\\r\"; done; echo; for w in $(seq 1 600); do [ -e go ] && break; sleep 0.2; done; echo late; sleep 120";

const startWith = (only: PluginList = jobsPlugins) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(`[plugins."@acme/automations"]\nenabled = true\n`, only);
    const daemon = yield* startDaemon(home);
    yield* endingCommands(home);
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
    const { sent, arrived } = frames(window);
    yield* promise(() => window.page.reload());
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    yield* resizedTo(window, 1500, 900);
    const tray = window.page.locator('section[aria-label="Running jobs"]');
    return { home, daemon, script, project, window, tray, sent, arrived };
  });

const start = startWith();

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer, EndedCommands), {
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
        yield* promise(() =>
          row(childTitle)
            .waitFor({ timeout: 20_000 })
            .catch(async (error) => {
              const shown = await page.locator("body").innerText();
              throw new Error(`${String(error)}\nthe window shows:\n${shown}`);
            }),
        );
        yield* promise(() => row(automation).waitFor());
        const names = yield* promise(() => tray.locator("button b").allInnerTexts());
        expect(names).toStrictEqual([shellTitle, childTitle, automation]);

        yield* promise(() => row(childTitle).click());
        const conversation = page.locator(`section[aria-label="Session ${child}"]`);
        yield* promise(() => conversation.waitFor());
        const field = conversation.getByRole("textbox", { name: "Message" });
        yield* promise(() => field.fill("also check the index"));
        yield* promise(() => field.press("Enter"));
        yield* promise(() =>
          conversation
            .locator('[aria-label="Conversation"]')
            .getByText("also check the index")
            .waitFor(),
        );
        const childJobs = () =>
          Effect.map(script("pico/jobs/list", { session: s1 }), (listed) =>
            (
              listed as {
                readonly jobs: ReadonlyArray<{
                  readonly id: string;
                  readonly title: string;
                  readonly state: string;
                }>;
              }
            ).jobs.filter(({ title }) => title === childTitle),
          );
        const [firstJob, ...others] = yield* childJobs();
        expect([firstJob?.state, others]).toStrictEqual(["running", []]);

        yield* promise(() => row(childTitle).waitFor({ state: "detached", timeout: 60_000 }));
        yield* promise(() =>
          page.getByRole("button", { name: `"${childTitle}" done (pico/sessions, job ` }).waitFor(),
        );
        const [ended, ...rest] = yield* childJobs();
        expect([ended?.id, ended?.state, rest]).toStrictEqual([firstJob?.id, "done", []]);
        const notices = (yield* script("pico/transcript/read", {
          session: s1,
          where: { _tag: "In", field: "kind", values: ["input"] },
        })) as { readonly entries: ReadonlyArray<{ readonly data: { readonly text?: string } }> };
        const report = notices.entries
          .map(({ data }) => data.text ?? "")
          .find((text) =>
            text.includes(`"${childTitle}" done (pico/sessions, job ${firstJob?.id}`),
          );
        expect(report).toContain("Reply to: also check the index");
        yield* promise(() => field.fill("tool: sleep 20; echo again"));
        yield* promise(() => field.press("Enter"));
        yield* promise(() => row(childTitle).waitFor({ timeout: 20_000 }));
        const again = (
          (yield* script("pico/jobs/list", { session: s1 })) as {
            readonly jobs: ReadonlyArray<{
              readonly id: string;
              readonly title: string;
              readonly state: string;
            }>;
          }
        ).jobs.filter(({ title, state }) => title === childTitle && state === "running");
        expect(again).toHaveLength(1);
        expect(again[0]?.id).not.toBe(firstJob?.id);

        expect(sent.filter((each) => each.includes("pico/shell/tail"))).toStrictEqual([]);

        yield* promise(() => row(shellTitle).click());
        yield* promise(() => tray.getByText("progress 100").waitFor({ timeout: 10_000 }));
        expect(yield* promise(() => tray.locator("code").innerText())).toContain("[ -e go ]");
        expect(
          yield* promise(() => tray.getByTestId("jobs-ui/output-line").allInnerTexts()),
        ).toStrictEqual(["green", "progress 100%"]);
        expect(sent.filter((each) => each.includes("pico/shell/tail"))).toHaveLength(1);
        yield* writeFile(`${project}/go`, "");
        yield* promise(() => tray.getByText("late", { exact: true }).waitFor({ timeout: 2_000 }));

        yield* promise(() => row(shellTitle).click());
        yield* promise(() =>
          tray.getByText("late", { exact: true }).waitFor({ state: "detached" }),
        );

        yield* promise(() => row(automation).click());
        yield* promise(() => page.getByRole("heading", { name: "acme/shop#7" }).waitFor());
        yield* promise(() => page.getByText("the checks run").waitFor({ timeout: 20_000 }));

        yield* promise(() => row(shellTitle).click());
        yield* promise(() => stopOf(page, tray, shellTitle).click());
        yield* promise(() => row(shellTitle).waitFor({ state: "detached", timeout: 10_000 }));
        yield* promise(() =>
          page
            .getByRole("button", { name: `"${shellTitle}" cancelled (pico/shell, job ` })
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
        const field = window.page.locator("[data-message-field]");
        const stable = promise(async () => {
          let last = JSON.stringify(await field.boundingBox());
          for (let same = 0; same < 4;) {
            await window.page.waitForTimeout(250);
            const now = JSON.stringify(await field.boundingBox());
            same = now === last ? same + 1 : 0;
            last = now;
          }
          return field.boundingBox();
        });
        const boxBefore = yield* stable;
        yield* Effect.forkChild(
          script("pico/shell/run", {
            command: 'for i in $(seq 1 240); do echo "tick $i"; sleep 1; done',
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
        yield* promise(() => stopOf(window.page, tray, shellTitle).click());
        yield* promise(() => tray.waitFor({ state: "detached", timeout: 15_000 }));
        yield* Effect.sleep("500 millis");
        expect(yield* stable).toStrictEqual(boxBefore);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "receives at most one item a second, of at most 6 lines, for a command that prints 10,000 lines a second",
    () =>
      Effect.gen(function* () {
        const { script, project, tray, arrived } = yield* start;
        yield* Effect.forkChild(
          script("pico/shell/run", {
            command:
              "i=0; for k in $(seq 1 1200); do seq $i $((i + 999)); i=$((i + 1000)); sleep 0.1; done",
            title: shellTitle,
            cwd: project,
            session: s1,
          }),
        );
        const row = tray.getByRole("button", { name: shellTitle });
        yield* promise(() => row.waitFor({ timeout: 90_000 }));
        yield* promise(() => row.click());
        yield* Effect.sleep("8 seconds");
        yield* promise(() => row.click());
        const seconds = new Set(arrived.map(({ at }) => Math.floor(at / 1000)));
        expect(arrived.length).toBeGreaterThanOrEqual(4);
        expect(arrived.length).toBeLessThanOrEqual(10);
        expect(Math.max(...arrived.map(({ size }) => size))).toBeLessThan(1_500);
        expect(seconds.size).toBeGreaterThanOrEqual(arrived.length - 1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "goes on when the page of automations is off: a click on an automation's row opens a tab that says no plugin provides the page",
    () =>
      Effect.gen(function* () {
        const { script, window, tray } = yield* startWith(
          jobsPlugins.filter((folder) => folder !== "automation-ui"),
        );
        const { page } = window;
        yield* script("pico/automation-tools/start", {
          automation,
          payload: { repo: "acme/shop", pr: 7 },
          session: s1,
        });
        const row = tray.getByRole("button", { name: automation });
        yield* promise(() => row.waitFor({ timeout: 20_000 }));
        yield* promise(() => row.click());
        yield* promise(() =>
          page.getByText("no plugin provides pico/automation-ui/execution").waitFor(),
        );
        yield* promise(() => row.waitFor());
        expect(yield* promise(() => page.locator("[data-message-field]").count())).toBeGreaterThan(
          0,
        );
      }).pipe(Effect.scoped),
    120_000,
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
        yield* promise(() => page.locator("[data-message-field]").waitFor({ timeout: 20_000 }));
        expect(yield* promise(() => card.count())).toBe(0);
        expect(yield* promise(() => row.count())).toBe(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps the tray, a long command and long lines within bounds at both widths, and reaches every row by keyboard",
    () =>
      Effect.gen(function* () {
        const { script, project, window, tray } = yield* start;
        const { page } = window;
        const long = `: "${"c".repeat(5000)}"; for k in $(seq 1 240); do for n in 1 2 3 4 5 6; do printf '%s\\n' "$(yes w$n | head -n 60 | tr '\\n' ' ' | head -c 200)"; done; sleep 1; done`;
        const started = [] as Array<string>;
        for (let pr = 1; pr <= 29; pr++) {
          const { execution } = (yield* script("pico/automation-tools/start", {
            automation,
            payload: { repo: "acme/shop", pr },
            session: s1,
          })) as { readonly execution: string };
          started.push(execution);
        }
        yield* Effect.forkChild(
          script("pico/shell/run", { command: long, title: shellTitle, cwd: project, session: s1 }),
        );
        const shell = tray.getByRole("button", { name: shellTitle });
        yield* promise(() => tray.getByRole("button", { name: /more running/ }).click());
        yield* promise(() => shell.waitFor({ timeout: 90_000 }));
        const list = tray.getByTestId("jobs-ui/list");
        const box = (locator: import("playwright").Locator) =>
          promise(async () => (await locator.boundingBox()) ?? { x: 0, y: 0, width: 0, height: 0 });
        const field = page.locator("[data-message-field]");
        const within = Effect.gen(function* () {
          expect((yield* box(list)).height).toBeLessThanOrEqual(401);
          const composer = yield* box(field);
          const viewport = yield* promise(() =>
            page.evaluate(() => (globalThis as unknown as { innerHeight: number }).innerHeight),
          );
          expect(composer.y + composer.height).toBeLessThanOrEqual(viewport);
          expect((yield* box(tray)).y).toBeGreaterThan(0);
        });
        yield* within;
        yield* promise(() => page.locator("body").focus());
        const firstRow = tray
          .getByTestId("jobs-ui/job")
          .and(page.locator(`[data-job="${started[0]}"]`));
        yield* promise(() => firstRow.getByRole("button", { name: automation }).focus());
        const focusedName = () =>
          promise(() => page.evaluate(() => document.activeElement?.textContent ?? ""));
        for (let tries = 0; tries < 60 && !(yield* focusedName()).includes(shellTitle); tries++)
          yield* promise(() => page.keyboard.press("Tab"));
        expect(yield* focusedName()).toContain(shellTitle);
        const listBox = yield* box(list);
        const rowBox = yield* box(shell);
        expect(rowBox.y).toBeGreaterThanOrEqual(listBox.y - 1);
        expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(listBox.y + listBox.height + 1);
        yield* promise(() => page.keyboard.press("Enter"));
        const output = tray.locator('[aria-label="Latest output"]');
        yield* settled(
          promise(() => tray.getByTestId("jobs-ui/output-line").filter({ visible: true }).count()),
          (shown) => shown >= 6,
          "10 seconds",
        );
        const command = tray.locator('[aria-label="Command"]');
        const bounded = Effect.gen(function* () {
          yield* within;
          expect((yield* box(command)).height).toBeLessThanOrEqual(160);
          expect(
            yield* promise(() => command.evaluate((el) => el.scrollHeight > el.clientHeight)),
          ).toBe(true);
          const tailBox = yield* box(output);
          const lines = yield* promise(() => tray.getByTestId("jobs-ui/output-line").all());
          expect(lines.length).toBeGreaterThanOrEqual(6);
          for (const each of lines) {
            const line = yield* box(each);
            expect(line.height).toBeLessThan(24);
            expect(line.y + line.height).toBeLessThanOrEqual(tailBox.y + tailBox.height);
          }
        });
        yield* bounded;
        yield* promise(() => command.focus());
        expect(
          yield* promise(() =>
            page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
          ),
        ).toBe("Command");
        yield* resize(window, 800, 844);
        yield* Effect.sleep("1500 millis");
        yield* bounded;
      }).pipe(Effect.scoped),
    400_000,
  );
});
