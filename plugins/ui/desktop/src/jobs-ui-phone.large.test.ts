import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { makeDirectory, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp } from "../test/electron.ts";
import { promise } from "../test/layout-window.ts";
import { phoneWindow } from "../test/phone-window.ts";
import { EndedCommands, endingCommands } from "../test/jobs.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };

const shellTitle = "Run the slow test suite";
const quietTitle = "Wait for the chart server";
const childTitle = "Review the migration";
const slow =
  'printf \'\\033[32mgreen\\033[0m\\n\'; for i in 10 50 100; do printf "progress $i%%\\r"; done; echo; for w in $(seq 1 600); do [ -e go ] && break; sleep 0.2; done; echo late; for i in $(seq 1 240); do echo "tick $i"; sleep 1; done';

interface Listed {
  readonly jobs: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly state: string;
  }>;
}

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer, EndedCommands), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("the tray on the phone's page", (it) => {
  it.effect(
    "counts up the time, loads a shell row only when it is opened, ends the subscription while another page covers it, stops a job, opens a child as a page and types to it, and goes on after the link drops",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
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
        yield* script("pico/loop/send", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WV0000000A1",
          text: "say: running",
        });
        const { page, arrived, subscribed } = yield* phoneWindow(home.home);
        const now = () => Number(process.hrtime.bigint() / 1_000_000n);
        const tray = page.locator('section[aria-label="Running jobs"]');
        const row = (name: string) => tray.getByRole("button", { name });
        yield* promise(() => page.getByRole("button", { name: "Back", exact: true }).click());
        yield* promise(() => page.locator(`[title$="${s1}"]`).click());
        yield* promise(() => page.locator("[data-message-field]").first().waitFor());
        expect(yield* promise(() => tray.count())).toBe(0);

        yield* Effect.forkChild(
          script("pico/shell/run", { command: slow, title: shellTitle, cwd: project, session: s1 }),
        );
        yield* Effect.forkChild(
          script("pico/shell/run", {
            command: "sleep 120",
            title: quietTitle,
            cwd: project,
            session: s1,
          }),
        );
        const summary = tray.getByRole("button", { name: "2 running" });
        yield* promise(() => summary.waitFor({ timeout: 90_000 }));
        expect(yield* promise(() => tray.getByRole("button", { name: shellTitle }).count())).toBe(
          0,
        );
        yield* promise(() => summary.click());
        yield* promise(() => row(shellTitle).waitFor());
        yield* promise(() => row(quietTitle).waitFor());
        const names = yield* promise(() => tray.locator("button b").allInnerTexts());
        expect(names).toStrictEqual([shellTitle, quietTitle, "Show less"]);
        yield* Effect.sleep("3 seconds");
        expect([arrived.length, subscribed.length]).toStrictEqual([0, 0]);

        const timeOf = (name: string) =>
          promise(async () => {
            const text = (await row(name).locator("time").innerText()).trim();
            const [, minutes = "0", seconds = "0"] = /^(?:(\d+)m )?(\d+)s$/u.exec(text) ?? [];
            return Number(minutes) * 60 + Number(seconds);
          });
        const first = yield* timeOf(shellTitle);
        yield* Effect.sleep("4 seconds");
        expect((yield* timeOf(shellTitle)) - first).toBeGreaterThanOrEqual(3);

        yield* promise(() => row(shellTitle).click());
        yield* promise(() => tray.getByText("progress 100%").waitFor({ timeout: 10_000 }));
        expect(
          yield* promise(() => tray.locator("code, [aria-label='Command']").first().innerText()),
        ).toContain("[ -e go ]");
        const lines = () =>
          promise(() => tray.locator('[aria-label="Latest output"] p').allInnerTexts());
        expect((yield* lines()).slice(0, 2)).toStrictEqual(["green", "progress 100%"]);
        expect(subscribed).toHaveLength(1);
        const wrote = now();
        yield* writeFile(`${project}/go`, "");
        yield* promise(() => tray.getByText("late", { exact: true }).waitFor({ timeout: 2_000 }));
        expect(now() - wrote).toBeLessThan(2_000);
        yield* Effect.sleep("3 seconds");
        const last = Number((yield* lines()).at(-1)?.replace("tick ", "") ?? 0);
        const age = yield* timeOf(shellTitle);
        expect(Number.isFinite(last) && last >= 1).toBe(true);
        expect(age).toBeGreaterThanOrEqual(last);

        yield* promise(() => row(quietTitle).click());
        yield* promise(() => tray.getByText("No output yet").waitFor({ timeout: 10_000 }));
        yield* promise(() => tray.getByRole("button", { name: "Stop" }).last().click());
        yield* promise(() => row(quietTitle).waitFor({ state: "detached", timeout: 15_000 }));
        yield* promise(() =>
          page
            .getByText(`"${quietTitle}" cancelled (pico/shell, job `, { exact: false })
            .first()
            .waitFor(),
        );

        const { session: child } = (yield* script("pico/sessions/spawn", {
          prompt: "tool: sleep 28; echo reviewed",
          cwd: project,
          session: s1,
          title: childTitle,
        })) as { readonly session: string };
        yield* promise(() => row(childTitle).waitFor());
        const before = arrived.length;
        yield* promise(() => row(childTitle).click());
        yield* promise(() => page.locator(`section[aria-label="Session ${child}"]`).waitFor());
        yield* Effect.sleep("1500 millis");
        const hiddenFrom = arrived.length;
        yield* Effect.sleep("3 seconds");
        expect(arrived.length).toBe(hiddenFrom);
        expect(hiddenFrom).toBeGreaterThanOrEqual(before);
        const field = page
          .locator(`section[aria-label="Session ${child}"] [data-message-field]`)
          .first();
        yield* promise(() => field.fill("also check the index"));
        yield* promise(() => field.press("Enter"));
        yield* promise(() =>
          page
            .locator('[aria-label="Conversation"]')
            .getByText("also check the index")
            .first()
            .waitFor(),
        );
        const childJobs = () =>
          Effect.map(script("pico/jobs/list", { session: s1 }), (listed) =>
            (listed as unknown as Listed).jobs.filter(({ title }) => title === childTitle),
          );
        const [running, ...others] = yield* childJobs();
        expect([running?.state, others]).toStrictEqual(["running", []]);
        yield* promise(() => page.getByRole("button", { name: "Back" }).first().click());
        yield* promise(() =>
          tray
            .getByText(/tick \d+/u)
            .last()
            .waitFor({ timeout: 10_000 }),
        );
        const resumed = arrived.length;
        yield* Effect.sleep("3 seconds");
        expect(arrived.length).toBeGreaterThan(resumed);
        expect(subscribed.length).toBe(3);

        yield* promise(() => row(childTitle).waitFor({ state: "detached", timeout: 60_000 }));
        const [ended, ...rest] = yield* childJobs();
        expect([ended?.id, ended?.state, rest]).toStrictEqual([running?.id, "done", []]);

        const lastBefore = Number((yield* lines()).at(-1)?.replace("tick ", "") ?? 0);
        yield* daemon.stop;
        yield* Effect.sleep("2 seconds");
        yield* startDaemon(home);
        yield* promise(async () => {
          await page.waitForFunction(
            (n) => {
              const text =
                [...document.querySelectorAll('[aria-label="Latest output"] p')].at(-1)
                  ?.textContent ?? "";
              return Number(text.replace("tick ", "")) > n + 3;
            },
            lastBefore,
            { timeout: 60_000 },
          );
        });
        yield* promise(() => tray.getByRole("button", { name: "Stop" }).first().click());
        yield* promise(() => tray.waitFor({ state: "detached", timeout: 15_000 }));
      }).pipe(Effect.scoped),
    600_000,
  );
});
