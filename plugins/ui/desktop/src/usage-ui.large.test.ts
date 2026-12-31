import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import type { TranscriptApi } from "@usepico/transcript/api";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import {
  boxOf,
  fieldValue,
  openFromTree,
  focusIsOn,
  panels,
  pickSidebar,
  promise,
  resizedTo as resize,
  settled,
  stillScroll,
  sidebar,
  statusOf,
} from "../test/layout-window.ts";
import { betweenPico } from "../test/new-session.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

const model = { provider: "anthropic", model: "claude-fable-5" };
const reply = (
  content: ReadonlyArray<Schema.Json>,
  usage: Record<string, number>,
  startedAt?: number,
): NewEntry => ({
  kind: "model-result",
  data: {
    _tag: "Reply",
    model,
    content,
    stop: "end",
    usage,
    seen: 1,
    ...(startedAt === undefined ? {} : { startedAt }),
  },
});

// An entry made at the moment it is written, so that its start time is that long before the time pico stores.
type Step = NewEntry | Effect.Effect<NewEntry>;
const took = (
  content: ReadonlyArray<Schema.Json>,
  usage: Record<string, number>,
  seconds: number,
): Step =>
  Effect.map(Clock.currentTimeMillis, (now) => reply(content, usage, now - seconds * 1000));

const call = (id: string): Schema.Json => ({
  type: "call",
  id,
  name: "bash",
  input: { command: "ls" },
});
const text = (said: string): Schema.Json => ({ type: "text", text: said });
const tokens = (input: number, cost?: number) => ({
  input,
  output: input * 2,
  cacheRead: input * 100,
  cacheWrite: input * 3,
  ...(cost === undefined ? {} : { cost }),
});

const used = (input: number, cacheRead: number, cacheWrite: number, output: number) => ({
  input,
  cacheRead,
  cacheWrite,
  output,
  cost: 0.03,
});

// A question answered by a text and a call, a call alone and a final text, which took 10, 15 and 24
// seconds, then a second question whose reply has no stored cost and no start time.
const entries: ReadonlyArray<Step> = [
  { kind: "model", key: "model", data: { model } },
  {
    kind: "input",
    key: "01KDVDNAZ9GMVY4WD7SY5WW002",
    data: { from: "pico/server", text: "fix login" },
  },
  { kind: "run-start", data: {} },
  took([text("First text"), call("c1")], used(1200, 52000, 3100, 640), 10),
  { kind: "tool-result", data: { call: "c1", failed: false, text: "ok" } },
  took([call("c2")], used(1400, 60000, 3300, 700), 15),
  { kind: "tool-result", data: { call: "c2", failed: false, text: "ok" } },
  took([text("Final text")], used(2000, 69000, 3400, 1010), 24),
  { kind: "run-end", data: { _tag: "Done" } },
  {
    kind: "input",
    key: "01KDVDNAZ9GMVY4WD7SY5WW003",
    data: { from: "pico/server", text: "and again" },
  },
  { kind: "run-start", data: {} },
  reply([text("Old text")], tokens(500)),
  { kind: "run-end", data: { _tag: "Done" } },
];

const openedWith = (entries: ReadonlyArray<Step>, count: number) =>
  Effect.gen(function* () {
    const picoHome = yield* picoHomeWith();
    const { dir, home, release, env } = picoHome;
    const daemon = yield* startDaemon({ home, release, env });
    const script = yield* scriptOn(home);
    const project = `${dir}/harbor`;
    yield* makeDirectory(project);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "harbor",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/transcript/create", { id: s1, cwd: project });
    for (const step of entries)
      yield* script("pico/transcript/write", {
        session: s1,
        entries: [Effect.isEffect(step) ? yield* step : step],
      });
    yield* script("pico/workspaces/open", { workspace, session: s1 });
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    const conversation = window.page.locator('[aria-label="Conversation"]');
    const footers = conversation.locator("[data-footer]");
    yield* settled(
      promise(() => footers.count()),
      (shown) => shown === count,
      "15 seconds",
    );
    yield* settled(
      promise(() => conversation.locator("[data-pending]").count()),
      (pending) => pending === 0,
      "15 seconds",
    );
    return {
      window,
      daemon,
      picoHome,
      footers,
      usage: (footer: Locator) => footer.getByRole("button", { name: "Usage" }),
    };
  });

const opened = openedWith(entries, 3);

const panelOf = ({ page }: Window) => page.getByRole("dialog");

const tableOf = ({ page }: Window) =>
  promise(() =>
    page
      .getByRole("dialog")
      .locator("tr")
      .evaluateAll((rows) =>
        rows.map((row) => [...row.children].map((cell) => (cell.textContent ?? "").trim())),
      ),
  );

// The model time is measured from the writes, a few milliseconds off the 49 s that gives 48 tok/s.
const speed = /^2\.4k · ~4[789] tok\/s$/u;

const dump = (value: unknown) => JSON.stringify(value);

const place = (button: Locator) =>
  promise(() =>
    button.evaluate((each) => {
      const scroller = each.closest('[aria-label="Conversation"]') as HTMLElement;
      return {
        scrollTop: scroller.scrollTop,
        scrollHeight: scroller.scrollHeight,
        clientHeight: scroller.clientHeight,
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        offset: each.getBoundingClientRect().top - scroller.getBoundingClientRect().top,
      };
    }),
  );

const watch = (button: Locator, press: () => Promise<unknown>) =>
  Effect.gen(function* () {
    const before = yield* place(button);
    const samples = [];
    yield* promise(press);
    for (let tick = 0; tick < 12; tick++) {
      samples.push(yield* place(button));
      yield* Effect.sleep("100 millis");
    }
    const moved = samples.filter((each) => Math.abs(each.offset - before.offset) > 1);
    expect(moved, dump({ before, samples })).toEqual([]);
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the Usage button in the reply footer of the desktop window", (it) => {
  it.effect(
    "shows the cost and the numbers behind it for the question up to the last text, and no button under an earlier text, closes on Escape and on a click outside with the focus back on the button",
    () =>
      Effect.gen(function* () {
        const { window, daemon, picoHome, footers, usage } = yield* opened;
        const [first, last, old] = [footers.nth(0), footers.nth(1), footers.nth(2)] as const;
        expect(yield* promise(() => footers.locator('button[aria-label="Usage"]').count())).toBe(2);
        expect(yield* promise(() => usage(first).count())).toBe(0);
        yield* promise(() => first.locator("xpath=..").hover());
        yield* Effect.sleep("600 millis");
        expect(yield* promise(() => usage(first).count())).toBe(0);
        expect(yield* promise(() => panelOf(window).count())).toBe(0);

        yield* promise(() => usage(last).click());
        yield* settled(tableOf(window), (rows) => rows.length === 4);
        const rows = yield* tableOf(window);
        expect([rows[0], rows[1], rows[3]]).toStrictEqual([
          ["Estimated cost", "$0.09"],
          ["Input", "195k · 93% cached"],
          ["Model requests", "3"],
        ]);
        expect(rows[2]?.[0]).toBe("Output");
        expect(rows[2]?.[1]).toMatch(speed);
        expect(yield* promise(() => panelOf(window).locator("p").first().textContent())).toMatch(
          /fable/iu,
        );
        expect(yield* promise(() => usage(last).getAttribute("aria-expanded"))).toBe("true");
        expect(yield* promise(() => panelOf(window).getByRole("columnheader").count())).toBe(0);

        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* settled(
          promise(() => panelOf(window).count()),
          (count) => count === 0,
        );
        expect(yield* focusIsOn(usage(last))).toBe(true);

        yield* promise(() => usage(last).click());
        yield* settled(tableOf(window), (rows) => rows.length === 4);
        yield* promise(() => window.page.mouse.click(2, 2));
        yield* settled(
          promise(() => panelOf(window).count()),
          (count) => count === 0,
        );
        expect(yield* focusIsOn(usage(last))).toBe(true);

        yield* promise(() => usage(old).click());
        yield* settled(tableOf(window), (rows) => rows.length === 3);
        expect(yield* tableOf(window)).toStrictEqual([
          ["Input", "52k · 96% cached"],
          ["Output", "1k"],
          ["Model requests", "1"],
        ]);
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* settled(
          promise(() => panelOf(window).count()),
          (count) => count === 0,
        );

        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* promise(() => usage(last).click());
        yield* settled(
          promise(() => panelOf(window).textContent()),
          (text) => text?.includes("could not be read") === true,
        );
        expect(yield* promise(() => panelOf(window).textContent())).toMatch(
          /^The usage could not be read: pico is not reachable/u,
        );
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* startDaemon(picoHome);
        yield* settled(statusOf(window), (status) => status !== "Disconnected", "30 seconds");
        yield* promise(() => usage(last).click());
        yield* settled(tableOf(window), (rows) => rows.length === 4, "30 seconds");
        expect((yield* tableOf(window)).at(0)).toStrictEqual(["Estimated cost", "$0.09"]);
      }).pipe(Effect.scoped),
    240_000,
  );
  it.effect(
    "keeps the focus where a click on something focusable puts it, and returns it to the button for a second press and a click on nothing",
    () =>
      Effect.gen(function* () {
        const { window, footers, usage } = yield* opened;
        const { page } = window;
        yield* resize(window, 1400, 1000);
        const last = footers.nth(1);
        const field = page.getByRole("textbox", { name: "Message" });
        const closed = settled(
          promise(() => panelOf(window).count()),
          (count) => count === 0,
        );
        const open = Effect.gen(function* () {
          yield* promise(() => usage(last).click());
          yield* settled(tableOf(window), (rows) => rows.length === 4);
        });

        yield* open;
        yield* promise(() => field.click());
        yield* closed;
        yield* promise(() => page.keyboard.type("hello"));
        expect(yield* fieldValue(field)).toBe("hello");

        yield* open;
        yield* promise(() => usage(last).click());
        yield* closed;
        expect(yield* focusIsOn(usage(last))).toBe(true);

        yield* open;
        yield* promise(() => page.mouse.click(2, 2));
        yield* closed;
        expect(yield* focusIsOn(usage(last))).toBe(true);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "opens another reply's panel with one click and closes the first",
    () =>
      Effect.gen(function* () {
        const { window, footers, usage } = yield* opened;
        const [last, old] = [footers.nth(1), footers.nth(2)] as const;
        yield* resize(window, 1400, 1000);
        yield* promise(() => usage(old).click());
        yield* settled(tableOf(window), (rows) => rows.length === 3);
        yield* promise(() => usage(last).click());
        yield* settled(tableOf(window), (rows) => rows.length === 4);
        yield* settled(
          promise(() => panelOf(window).count()),
          (count) => count === 1,
        );
        expect(yield* promise(() => usage(last).getAttribute("aria-expanded"))).toBe("true");
        expect(yield* promise(() => usage(old).getAttribute("aria-expanded"))).toBe("false");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "names the dialog Usage",
    () =>
      Effect.gen(function* () {
        const { window, footers, usage } = yield* opened;
        yield* promise(() => usage(footers.nth(1)).click());
        yield* settled(tableOf(window), (rows) => rows.length === 4);
        expect(
          yield* promise(() => window.page.getByRole("dialog", { name: "Usage" }).count()),
        ).toBe(1);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "has no button under a text while its run goes on, and one under its last text once the run ends, without a reload",
    () =>
      Effect.gen(function* () {
        const running = entries.slice(0, 4);
        const { picoHome, footers, usage } = yield* openedWith(running, 1);
        expect(yield* promise(() => usage(footers).count())).toBe(0);
        const script = yield* scriptOn(picoHome.home);
        yield* script("pico/transcript/write", {
          session: s1,
          entries: [{ kind: "run-end", data: { _tag: "Done" } }],
        });
        yield* settled(
          promise(() => usage(footers).count()),
          (count) => count === 1,
          "15 seconds",
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  const placed = (width: number) =>
    Effect.gen(function* () {
      const { window, footers, usage } = yield* opened;
      const { page } = window;
      yield* resize(window, width, 900);
      yield* pickSidebar(window, "Sessions");
      yield* promise(() => usage(footers.nth(1)).click());
      yield* settled(tableOf(window), (rows) => rows.length === 4);
      yield* Effect.sleep("300 millis");
      return {
        conversation: yield* boxOf(page.locator('[aria-label="Conversation"]')),
        sidebarBox: yield* boxOf(sidebar(window)),
        panelBox: yield* boxOf(panelOf(window)),
        footerBox: yield* boxOf(footers.nth(1)),
      };
    }).pipe(Effect.scoped);

  it.effect(
    "starts the panel at the footer's left edge, within the conversation and clear of the sidebar",
    () =>
      Effect.gen(function* () {
        const { conversation, sidebarBox, panelBox, footerBox } = yield* placed(1400);
        expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(conversation.x + 1);
        expect(Math.abs(panelBox.x - footerBox.x)).toBeLessThan(2);
        expect(panelBox.width).toBeLessThanOrEqual(264);
        expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(
          conversation.x + conversation.width,
        );
      }),
    240_000,
  );

  it.effect(
    "keeps the panel within a conversation too narrow for 264 px, beside the sidebar",
    () =>
      Effect.gen(function* () {
        const { conversation, sidebarBox, panelBox } = yield* placed(760);
        expect(conversation.width).toBeLessThan(264);
        expect(sidebarBox.x + sidebarBox.width).toBeLessThanOrEqual(conversation.x + 1);
        expect(panelBox.x).toBeGreaterThanOrEqual(conversation.x);
        expect(panelBox.x + panelBox.width).toBeLessThanOrEqual(
          conversation.x + conversation.width,
        );
      }),
    240_000,
  );

  it.effect(
    "shows no full date under the time after a click on the button, with the panel open or closed by the mouse",
    () =>
      Effect.gen(function* () {
        const { window, footers, usage } = yield* opened;
        const first = footers.nth(1);
        const dateShown = promise(() =>
          first
            .locator("[data-full]")
            .evaluate((time) => getComputedStyle(time, "::after").display),
        );
        yield* promise(() => usage(first).click());
        yield* settled(tableOf(window), (rows) => rows.length === 4);
        yield* promise(() => window.page.mouse.move(0, 0));
        expect(yield* dateShown).toBe("none");
        yield* promise(() => usage(first).click());
        yield* settled(
          promise(() => panelOf(window).count()),
          (count) => count === 0,
        );
        yield* promise(() => window.page.mouse.move(0, 0));
        expect(yield* dateShown).toBe("none");
      }).pipe(Effect.scoped),
    240_000,
  );
});

const many: ReadonlyArray<NewEntry> = [
  { kind: "model", key: "model", data: { model } },
  {
    kind: "input",
    key: "01KDVDNAZ9GMVY4WD7SY5WW002",
    data: { from: "pico/server", text: "question" },
  },
  { kind: "run-start", data: {} },
  ...Array.from({ length: 10 }, (_, at) =>
    reply([text(`Reply ${at}: ${"text ".repeat(90)}`)], tokens(100, 0.01)),
  ),
  { kind: "run-end", data: { _tag: "Done" } },
];

const geometry = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const find = (selector: string) => {
        const found = document.querySelector<HTMLElement>(selector);
        if (found === null) throw new Error(`no ${selector}`);
        return found;
      };
      const rect = (element: Element) => {
        const { top, bottom } = element.getBoundingClientRect();
        return { top, bottom };
      };
      const scroller = find('[aria-label="Conversation"]');
      return {
        scroller: rect(scroller),
        panel: rect(find('[role="dialog"][aria-label="Usage"]')),
        owner: rect(find('button[aria-label="Usage"][aria-expanded="true"]')),
      };
    }),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the Usage panel in a long, scrolled conversation", (it) => {
  const wait = settled;
  const shown = (window: Window) =>
    Effect.gen(function* () {
      yield* wait(tableOf(window), (rows) => rows.length === 4);
      yield* Effect.sleep("600 millis");
      return yield* geometry(window);
    });
  const closeByEscape = (window: Window) =>
    Effect.gen(function* () {
      yield* promise(() => window.page.keyboard.press("Escape"));
      yield* wait(
        promise(() => panelOf(window).count()),
        (count) => count === 0,
      );
    });
  const wholeAndStill = (at: string, now: Effect.Success<ReturnType<typeof geometry>>) => {
    expect(now.panel.top, `${at}: top ${JSON.stringify(now)}`).toBeGreaterThanOrEqual(
      now.scroller.top - 1,
    );
    expect(now.panel.bottom, `${at}: bottom ${JSON.stringify(now)}`).toBeLessThanOrEqual(
      now.scroller.bottom + 1,
    );
  };

  it.effect(
    "opens by Enter, Space and the mouse, the first time and later, without scrolling the conversation, with every row in view",
    () =>
      Effect.gen(function* () {
        const { window, footers, usage } = yield* openedWith(many, 10);
        yield* resize(window, 1000, 700);
        const button = usage(footers.nth(9));
        const scroller = window.page.locator('[aria-label="Conversation"]');
        yield* promise(() => button.scrollIntoViewIfNeeded());
        yield* stillScroll(scroller);
        for (const [name, press] of [
          ["Enter", () => window.page.keyboard.press("Enter")],
          ["Space", () => window.page.keyboard.press("Space")],
          ["mouse", () => button.click()],
          ["Enter again", () => window.page.keyboard.press("Enter")],
          ["mouse again", () => button.click()],
        ] as const) {
          if (name !== "mouse" && name !== "mouse again") yield* promise(() => button.focus());
          yield* watch(button, press);
          wholeAndStill(name, yield* shown(window));
          expect(yield* focusIsOn(button), `${name}: focus`).toBe(true);
          yield* closeByEscape(window);
          expect(yield* focusIsOn(button)).toBe(true);
        }
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps the panel whole beside the message field, at the top edge, with a reply arriving and when the window is resized",
    () =>
      Effect.gen(function* () {
        const { window, footers, usage, picoHome } = yield* openedWith(many, 10);
        yield* resize(window, 1000, 700);
        const scroller = window.page.locator('[aria-label="Conversation"]');
        const last = usage(footers.nth(9));
        yield* promise(() => last.scrollIntoViewIfNeeded());
        yield* stillScroll(scroller);
        yield* promise(() => last.focus());
        yield* promise(() => window.page.keyboard.press("Enter"));
        const atBottom = yield* shown(window);
        wholeAndStill("bottom", atBottom);

        const script = yield* scriptOn(picoHome.home);
        yield* script("pico/transcript/write", {
          session: s1,
          entries: [reply([text("New reply")], tokens(100, 0.01))],
        });
        yield* wait(
          promise(() => footers.count()),
          (n) => n === 11,
          "15 seconds",
        );
        yield* Effect.sleep("600 millis");
        const arrived = yield* geometry(window);
        expect(
          Math.min(
            Math.abs(arrived.panel.top - arrived.owner.bottom),
            Math.abs(arrived.owner.top - arrived.panel.bottom),
          ),
        ).toBeLessThan(12);
        expect(arrived.panel.bottom).toBeLessThanOrEqual(arrived.scroller.bottom + 1);

        yield* resize(window, 900, 600);
        yield* Effect.sleep("600 millis");
        const resized = yield* geometry(window);
        expect(resized.panel.bottom).toBeLessThanOrEqual(resized.scroller.bottom + 1);
        expect(resized.panel.top).toBeGreaterThanOrEqual(resized.scroller.top - 1);
        yield* closeByEscape(window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "returns the focus to the button after a click on empty conversation space, and lets text be selected",
    () =>
      Effect.gen(function* () {
        const { window, footers, usage } = yield* openedWith(many, 10);
        yield* resize(window, 1000, 700);
        const { page } = window;
        const button = usage(footers.nth(9));
        yield* promise(() => button.click());
        yield* wait(tableOf(window), (rows) => rows.length === 4);
        const box = yield* boxOf(page.locator('[aria-label="Conversation"]'));
        yield* promise(() => page.mouse.click(box.x + box.width - 6, box.y + 30));
        yield* wait(
          promise(() => panelOf(window).count()),
          (count) => count === 0,
        );
        yield* wait(focusIsOn(button), (focused) => focused);

        yield* promise(() => button.click());
        yield* wait(tableOf(window), (rows) => rows.length === 4);
        const text = page.getByText("Reply 8:").first();
        const at = yield* boxOf(text);
        yield* promise(() => page.mouse.move(at.x + 4, at.y + 120));
        yield* promise(() => page.mouse.down());
        yield* promise(() => page.mouse.move(at.x + 300, at.y + 120, { steps: 5 }));
        yield* promise(() => page.mouse.up());
        yield* wait(
          promise(() => panelOf(window).count()),
          (count) => count === 0,
        );
        expect(
          yield* promise(() => page.evaluate(() => String(getSelection()).length)),
        ).toBeGreaterThan(5);
      }).pipe(Effect.scoped),
    240_000,
  );
  it.effect(
    "keeps the panel inside the conversation when pico answers late, on a slowed renderer",
    () =>
      Effect.gen(function* () {
        const { window, footers, usage } = yield* openedWith(many, 10);
        yield* resize(window, 1000, 560);
        const pico = yield* betweenPico(window);
        yield* wait(
          promise(() => footers.count()),
          (n) => n === 10,
          "15 seconds",
        );
        const cdp = yield* promise(() => window.page.context().newCDPSession(window.page));
        for (const rate of [1, 6]) {
          yield* promise(() => cdp.send("Emulation.setCPUThrottlingRate", { rate }));
          const last = usage(footers.nth(9));
          yield* promise(() =>
            last.evaluate((each) => {
              const scroller = document.querySelector('[aria-label="Conversation"]');
              if (scroller === null) throw new Error("no conversation");
              for (let step = 0; step < 4; step++) {
                const gap =
                  scroller.getBoundingClientRect().bottom - each.getBoundingClientRect().bottom;
                scroller.scrollTop -= gap - 110;
              }
              each.focus({ preventScroll: true });
            }),
          );
          yield* Effect.sleep("300 millis");
          yield* pico.hold("pico/usage-ui/usage");
          yield* promise(() => window.page.keyboard.press("Enter"));
          yield* Effect.sleep("1500 millis");
          const early = yield* geometry(window);
          yield* pico.release;
          yield* wait(tableOf(window), (rows) => rows.length === 4, "30 seconds");
          yield* Effect.sleep("1000 millis");
          const late = yield* geometry(window);
          const text = dump({ rate, early, late });
          expect(late.panel.bottom, text).toBeLessThanOrEqual(late.scroller.bottom + 1);
          expect(late.panel.top, text).toBeGreaterThanOrEqual(late.scroller.top - 1);
          yield* closeByEscape(window);
        }
      }).pipe(Effect.scoped),
    240_000,
  );
});
