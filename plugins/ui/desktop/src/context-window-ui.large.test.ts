import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import {
  fieldValue,
  openFromTree,
  panels,
  promise,
  requestsSent,
  resize,
  settled,
  statusOf,
} from "../test/layout-window.ts";
import { newPage, pressNew, send, showSidebarTree } from "../test/new-session.ts";
import { FirstParty, filling, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const haiku = { provider: "anthropic", model: "claude-haiku-4-5" };
const opus = { provider: "anthropic", model: "claude-opus-5" };

const withHome = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/harbor`;
  yield* makeDirectory(project);
  const { id: workspace } = (yield* script("pico/workspaces/create", {
    name: "harbor",
    projects: [project],
  })) as { readonly id: string };
  return { home, daemon, script, project, workspace };
});

const opened = (home: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    return window;
  });

const meterOf = ({ page }: Window) => page.getByRole("button", { name: /^Context window usage/u });
const named = ({ page }: Window, name: string) =>
  page.getByRole("button", {
    name: `Context window usage: ${name}`,
    exact: true,
  });

const colorOf = (button: Locator) => button.evaluate((each) => getComputedStyle(each).color);

const rowOf = ({ page }: Window) => page.getByTestId("composer-ui/row");

// The left edge of each of the row's visible items, in order, and the row's own width.
const rowItems = (window: Window) =>
  promise(() =>
    rowOf(window).evaluate((row) => {
      const leaves = [...row.querySelectorAll('[data-testid="composer-ui/item"]')].flatMap(
        (item) => [...item.children],
      );
      return {
        edges: leaves.flatMap((child) => {
          const box = child.getBoundingClientRect();
          return box.width === 0 ? [] : [Math.round(box.left)];
        }),
        gaps: leaves
          .filter((child) => child.getBoundingClientRect().width > 0)
          .map((child) => Math.round(child.getBoundingClientRect().width)),
        overflow: row.scrollWidth - row.clientWidth,
      };
    }),
  );

const costTip = (tip: Locator) =>
  settled(
    promise(() => tip.innerText()),
    (text) => text.includes("Session cost"),
    "20 seconds",
  );

const sentId = (n: number) => `01KDVDNAZ9GMVY4WD7SY5WV10${n}`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the context window meter in the desktop window", (it) => {
  it.effect(
    "shows the share of the window the newest reply filled, warns above the line pico compacts at, shows a dash after a compaction, follows a switch of the model and a rewind, and keeps its number while pico is away",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script, project, workspace } = yield* withHome;
        yield* script("pico/loop/create", {
          id: s1,
          cwd: project,
          model: haiku,
        });
        yield* script("pico/workspaces/open", { workspace, session: s1 });
        const window = yield* opened(home.home);
        yield* openFromTree(window, s1);
        const { page } = window;
        yield* promise(() => page.emulateMedia({ colorScheme: "light" }));
        const sending = (n: number, text: string) =>
          script("pico/loop/send", {
            session: s1,
            id: sentId(n),
            text,
          }) as Effect.Effect<{
            readonly seq: number;
          }>;
        const tip = page.getByRole("tooltip");

        yield* promise(() => page.getByRole("textbox", { name: "Message" }).waitFor());
        expect(yield* promise(() => meterOf(window).count())).toBe(0);
        yield* promise(() => page.locator("button[aria-label^='Model:']").waitFor());
        const bare = yield* rowItems(window);

        const first = yield* sending(1, filling({ input: 4_000, cacheRead: 60_000 }));
        yield* promise(() => named(window, "32%").waitFor({ timeout: 20_000 }));
        const quiet = yield* promise(() => colorOf(meterOf(window)));
        const row = yield* rowItems(window);
        expect(row.edges.length).toBe(bare.edges.length + 1);
        expect(row.overflow).toBeLessThanOrEqual(0);
        const [attach, model, meter, sendAt] = row.edges;
        expect(attach).toBeLessThan(model ?? 0);
        expect(model).toBeLessThan(meter ?? 0);
        expect(meter).toBeLessThan(sendAt ?? 0);
        yield* promise(() => meterOf(window).hover());
        yield* promise(() => tip.waitFor());
        expect(yield* costTip(tip)).toBe(
          "64k / 200k tokens · as of last reply\n\nSession cost (est.) $0.01",
        );

        yield* script("pico/loop/set-model", { session: s1, model: opus });
        yield* promise(() => named(window, "6%").waitFor());
        yield* script("pico/loop/set-model", { session: s1, model: haiku });
        yield* promise(() => named(window, "32%").waitFor());

        yield* sending(2, filling({ input: 150_000 }));
        yield* promise(() => named(window, "75%").waitFor({ timeout: 20_000 }));
        expect(yield* promise(() => colorOf(meterOf(window)))).toBe(quiet);

        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        expect(yield* promise(() => meterOf(window).textContent())).toBe("75%");
        yield* startDaemon(home);
        const back = yield* scriptOn(home.home);
        const rewindBefore = (input: number, n: number) =>
          Effect.gen(function* () {
            const { entries } = (yield* back("pico/transcript/read", {
              session: s1,
              before: input,
              order: "desc",
              limit: 1,
            } as never)) as { readonly entries: ReadonlyArray<{ readonly seq: number }> };
            return yield* back("pico/rewind/to", {
              session: s1,
              id: `01KDVDNAZ9GMVY4WD7SY5WR00${n}`,
              after: entries[0]?.seq,
            } as never);
          });
        yield* back("pico/loop/send", {
          session: s1,
          id: sentId(3),
          text: filling({ input: 156_000 }),
        });
        yield* promise(() => named(window, "78%").waitFor({ timeout: 30_000 }));
        const warning = yield* promise(() => colorOf(meterOf(window)));
        expect(warning).toBe("rgb(164, 98, 0)");
        expect(warning).not.toBe(quiet);
        yield* promise(() => page.mouse.move(0, 0));
        yield* promise(() => tip.waitFor({ state: "hidden" }));
        yield* promise(() => meterOf(window).hover());
        yield* promise(() => tip.waitFor());
        expect(yield* costTip(tip)).toBe(
          "156k / 200k tokens · as of last reply\n\nCompacts automatically above 75%\n\nSession cost (est.) $0.33",
        );
        const costOf = (session: string) =>
          back("pico/context-window-ui/cost", { session }) as Effect.Effect<number | null>;
        const reportOf = (input: { readonly by: ReadonlyArray<string> }) =>
          back("pico/stats/report", input) as Effect.Effect<{
            readonly rows: ReadonlyArray<{
              readonly purpose?: string;
              readonly session?: string;
              readonly requests: number;
              readonly usage: { readonly cost?: number };
            }>;
            readonly failed: ReadonlyArray<unknown>;
          }>;
        const byPurpose = yield* settled(
          reportOf({ by: ["purpose"] }),
          ({ rows }) => rows.some(({ purpose, requests }) => purpose === "title" && requests === 3),
          "30 seconds",
        );
        expect(byPurpose.failed).toStrictEqual([]);
        expect(byPurpose.rows.map(({ purpose, requests }) => [purpose, requests])).toStrictEqual([
          ["chat", 3],
          ["title", 3],
        ]);
        const total = yield* reportOf({ by: [] });
        expect(total.rows).toHaveLength(1);
        expect(total.rows[0]?.requests).toBe(6);
        expect(total.rows[0]?.usage.cost).toBeCloseTo(0.33, 2);
        expect(yield* costOf(s1)).toBeCloseTo(total.rows[0]?.usage.cost ?? 0, 10);
        yield* promise(() => page.emulateMedia({ colorScheme: "dark" }));
        yield* settled(
          promise(() => colorOf(meterOf(window))),
          (color) => color === "rgb(240, 176, 74)",
        );
        yield* promise(() => page.emulateMedia({ colorScheme: "light" }));

        const summaries = () =>
          home.requests.filter(({ body }) => JSON.stringify(body).includes("Write a summary"));
        expect(summaries()).toHaveLength(0);
        const costBefore = total.rows[0]?.usage.cost ?? 0;
        yield* back("pico/compaction/compact", { session: s1 });
        const dash = named(window, "not measured since the last compaction");
        yield* promise(() => dash.waitFor({ timeout: 20_000 }));
        expect(yield* promise(() => dash.textContent())).toBe("–");
        expect(yield* promise(() => dash.locator("circle").count())).toBe(1);
        expect(yield* promise(() => colorOf(dash))).toBe(quiet);
        yield* promise(() => page.mouse.move(0, 0));
        yield* promise(() => tip.waitFor({ state: "hidden" }));
        yield* promise(() => dash.hover());
        yield* promise(() => tip.waitFor());
        expect(yield* costTip(tip)).toBe(
          "Compacted. Updates after the next reply.\n\nSession cost (est.) $0.33",
        );
        const compacted = yield* reportOf({ by: ["purpose"] });
        const compaction = compacted.rows.find(({ purpose }) => purpose === "compaction");
        expect(compaction?.requests).toBe(1);
        expect(compaction?.usage.cost ?? 0).toBeGreaterThan(0);
        expect(yield* costOf(s1)).toBeCloseTo(costBefore + (compaction?.usage.cost ?? 0), 10);

        const fourth = (yield* back("pico/loop/send", {
          session: s1,
          id: sentId(4),
          text: filling({ input: 20_000 }),
        })) as { readonly seq: number };
        yield* promise(() => named(window, "10%").waitFor({ timeout: 20_000 }));
        yield* promise(() => page.mouse.move(0, 0));
        yield* promise(() => tip.waitFor({ state: "hidden" }));
        yield* promise(() => meterOf(window).hover());
        yield* promise(() => tip.waitFor());
        expect(yield* costTip(tip)).toBe(
          "20k / 200k tokens · as of last reply\n\nSession cost (est.) $0.35",
        );
        yield* promise(() => page.mouse.move(0, 0));
        yield* rewindBefore(fourth.seq, 1);
        yield* promise(() => dash.waitFor({ timeout: 20_000 }));
        yield* rewindBefore(first.seq, 2);
        yield* promise(() => meterOf(window).waitFor({ state: "detached", timeout: 20_000 }));
        expect(yield* rowItems(window)).toStrictEqual(bare);
        const child = (yield* back("pico/sessions/spawn", {
          prompt: filling({ input: 50_000 }),
          cwd: project,
          session: s1,
        })) as { readonly session: string };
        yield* settled(costOf(child.session), (cost) => cost !== null, "30 seconds");
        const ofAll = yield* settled(
          reportOf({ by: ["session"] }),
          ({ rows }) => rows.some(({ session }) => session === child.session),
          "30 seconds",
        );
        const rowOf = (session: string) => ofAll.rows.find((row) => row.session === session);
        const ofParent = rowOf(s1);
        const ofChild = rowOf(child.session);
        expect(ofChild?.usage.cost ?? 0).toBeGreaterThan(0);
        expect(ofChild?.requests).toBe(1);
        expect(yield* costOf(child.session)).toBeCloseTo(ofChild?.usage.cost ?? 0, 10);
        expect(ofParent?.requests).toBeGreaterThan(0);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "opens its tooltip on keyboard focus and closes it on Escape, which does nothing else, while a click or Enter on the meter changes nothing and sends nothing",
    () =>
      Effect.gen(function* () {
        const { home, script, project, workspace } = yield* withHome;
        yield* script("pico/loop/create", {
          id: s1,
          cwd: project,
          model: haiku,
        });
        yield* script("pico/workspaces/open", { workspace, session: s1 });
        yield* script("pico/loop/send", {
          session: s1,
          id: sentId(1),
          text: filling({ input: 4_000, cacheRead: 60_000 }),
        });
        const window = yield* opened(home.home);
        const sent = yield* requestsSent(window);
        yield* openFromTree(window, s1);
        const { page } = window;
        const field = page.getByRole("textbox", { name: "Message" });
        const tip = page.getByRole("tooltip");
        yield* promise(() => meterOf(window).waitFor({ timeout: 20_000 }));
        const layout = yield* panels(window);

        yield* promise(() => field.fill("keep this"));
        for (let tabs = 0; tabs < 8; tabs += 1) {
          yield* promise(() => page.keyboard.press("Tab"));
          if (
            yield* promise(() =>
              meterOf(window).evaluate((each) => each === document.activeElement),
            )
          )
            break;
        }
        yield* promise(() => tip.waitFor({ timeout: 2_000 }));
        expect(yield* costTip(tip)).toBe(
          "64k / 200k tokens · as of last reply\n\nSession cost (est.) $0.01",
        );
        expect(
          yield* promise(() =>
            meterOf(window).evaluate((each) => {
              const id = each.getAttribute("aria-describedby");
              return id === null ? null : document.getElementById(id)?.textContent;
            }),
          ),
        ).toContain("Session cost (est.) $0.01");

        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* promise(() => tip.isVisible())).toBe(true);
        yield* promise(() => meterOf(window).click());
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* promise(() => tip.isVisible())).toBe(true);

        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => tip.waitFor({ state: "hidden" }));
        expect(yield* fieldValue(field)).toBe("keep this");
        expect(yield* panels(window)).toStrictEqual(layout);
        expect(yield* promise(() => page.getByRole("dialog").count())).toBe(0);
        expect(yield* promise(() => meterOf(window).textContent())).toBe("32%");
        expect(sent.filter((each) => each.endsWith("pico/loop/send"))).toStrictEqual([]);
        const user = page.locator('[aria-label="Conversation"]').getByText("keep this");
        expect(yield* promise(() => user.count())).toBe(0);

        const picker = page.getByRole("button", { name: /^Model: / });
        yield* promise(() => picker.click());
        const menu = page.getByRole("dialog", { name: "Model" });
        yield* promise(() => menu.waitFor());
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => menu.waitFor({ state: "detached" }));
        expect(
          yield* promise(() => picker.evaluate((each) => each === document.activeElement)),
        ).toBe(true);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows no meter and leaves no gap in a new chat, shows it at the first reply without a reload, and keeps the row within a panel 320 px wide",
    () =>
      Effect.gen(function* () {
        const { home } = yield* withHome;
        const window = yield* opened(home.home);
        const { page } = window;
        yield* showSidebarTree(window);
        yield* pressNew(window);
        const draft = newPage(window);
        yield* promise(() => draft.model.click());
        yield* promise(() =>
          page.getByRole("combobox", { name: "Search models" }).fill("opus-5-5"),
        );
        for (let n = 0; n < 6; n += 1) yield* promise(() => page.keyboard.press("ArrowRight"));
        yield* promise(() => page.keyboard.press("Enter"));
        yield* promise(() =>
          page.getByRole("dialog", { name: "Model" }).waitFor({ state: "detached" }),
        );
        expect(yield* promise(() => meterOf(window).count())).toBe(0);
        yield* promise(() => draft.field.fill(filling({ input: 20_000 })));
        yield* send(window);
        yield* promise(() => named(window, "2%").waitFor({ timeout: 30_000 }));

        const panelWidth = () =>
          promise(() =>
            page.evaluate(
              () =>
                document
                  .querySelector('[data-testid="composer-ui/form"]')
                  ?.closest(".pico-tab")
                  ?.getBoundingClientRect().width ?? 0,
            ),
          );
        yield* resize(window, 420, 700);
        const wide = yield* settled(panelWidth(), (width) => width > 0 && width < 420);
        yield* resize(window, Math.round(420 + 320 - wide), 700);
        yield* settled(panelWidth(), (width) => Math.round(width) === 320);
        yield* promise(() =>
          rowOf(window).evaluate((row) => {
            const label = row.querySelector(
              '[data-testid="models-ui/chip"] [data-testid="models-ui/chip-name"]',
            );
            if (label?.firstChild)
              label.firstChild.textContent =
                "Claude Opus with a model name much longer than any picker label in the catalog";
          }),
        );
        const fits = yield* promise(() =>
          page.evaluate(() => {
            const row = document.querySelector('[data-testid="composer-ui/row"]');
            const button = document.querySelector(
              "form button[type=submit], form button[data-stop]",
            );
            if (row === null || button === null) return null;
            const box = row.getBoundingClientRect();
            const send = button.getBoundingClientRect();
            return {
              overflow: row.scrollWidth - row.clientWidth,
              sendInside: send.left >= box.left && send.right <= box.right,
              sendWide: send.width,
              gap:
                send.left -
                (document
                  .querySelector("form button[aria-label^='Context']")
                  ?.getBoundingClientRect().right ?? 0),
              longName:
                (document.querySelector('[data-testid="models-ui/chip-name"]')?.textContent ?? "")
                  .length > 60,
            };
          }),
        );
        expect(fits).toMatchObject({
          overflow: 0,
          sendInside: true,
          sendWide: 32,
          longName: true,
        });
        expect(fits?.gap).toBeGreaterThanOrEqual(8);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the cost line while pico/stats is off",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith('[plugins."@usepico/stats"]\nenabled = false\n');
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/harbor`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "harbor",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", { id: s1, cwd: project, model: haiku });
        yield* script("pico/workspaces/open", { workspace, session: s1 });
        yield* script("pico/loop/send", {
          session: s1,
          id: sentId(1),
          text: filling({ input: 4_000, cacheRead: 60_000 }),
        });
        const window = yield* opened(home.home);
        yield* openFromTree(window, s1);
        const tip = window.page.getByRole("tooltip");
        yield* promise(() => named(window, "32%").waitFor({ timeout: 20_000 }));
        yield* promise(() => meterOf(window).hover());
        yield* promise(() => tip.waitFor());
        expect(yield* costTip(tip)).toBe(
          "64k / 200k tokens · as of last reply\n\nSession cost (est.) $0.01",
        );
      }).pipe(Effect.scoped),
    240_000,
  );
});
