import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator, Page } from "playwright";
import { vi } from "vitest";
import { drawn, quarters } from "@usepico/images/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  enabled,
  opened as openedWith,
  pause,
  s1,
  s2,
  s3,
  sendName,
  typeMessage,
} from "../test/composer-row.ts";
import { composerRowPlugins } from "../test/plugin-lists.ts";
import { pickSidebar, promise, settled, sidebar, sidebarToggle } from "../test/layout-window.ts";
import { openerOf } from "../test/session-tree.ts";
import { FirstParty, filling, holding, type scriptOn } from "../test/pico.ts";

vi.setConfig({ testTimeout: 300_000 });

const opened = (
  toml: string,
  storage: Readonly<Record<string, string>> = {},
  sessions: ReadonlyArray<string> = [s1],
) => openedWith(toml, storage, sessions, {}, composerRowPlugins);

// Presses a view the way the user of this input does: a mouse click, a Tab to its selector and a key, or a touch.
const actor = (page: Page, mode: "mouse" | "keyboard" | "touch") =>
  Effect.gen(function* () {
    const cdp = yield* promise(() => page.context().newCDPSession(page));
    if (mode === "touch")
      yield* promise(() =>
        cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
      );
    return (target: Locator, selector: string, key: "Enter" | "Space") =>
      promise(async () => {
        if (mode === "mouse") return target.click();
        if (mode === "touch") {
          const box = await target.boundingBox();
          if (box === null) throw new Error("no box to touch");
          const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
          return;
        }
        for (let tabs = 0; tabs < 60; tabs += 1) {
          if (await page.evaluate((each) => document.activeElement?.matches(each), selector)) break;
          await page.keyboard.press("Tab");
        }
        await page.keyboard.press(key);
      });
  });

const userMessages = (page: Page, text: string) =>
  promise(async () => {
    const conversation = await page.locator('[aria-label="Conversation"]').innerText();
    return conversation.split(text).length - 1;
  });

type Script = Effect.Success<ReturnType<typeof scriptOn>>;

const inputsOf = (script: Script, text: string) =>
  Effect.map(
    script("pico/transcript/read", { session: s1, limit: 1000 }),
    (read) =>
      (
        read as {
          readonly entries: ReadonlyArray<{ readonly kind: string; readonly data: unknown }>;
        }
      ).entries.filter(({ kind, data }) => kind === "input" && JSON.stringify(data).includes(text))
        .length,
  );

const emitted = (page: Page) =>
  promise(() => page.evaluate(() => Number(localStorage.getItem("row-traps-emitted") ?? 0)));

const trapped = (variant: "plain" | "untyped" | "twice") =>
  Effect.gen(function* () {
    const { home, page, script } = yield* opened(enabled("row-traps-ui"), {
      "row-traps-send": variant,
    });
    const button = sendName(page);
    yield* promise(() => button.waitFor());
    expect(yield* promise(() => button.getAttribute("type"))).toBe(
      variant === "untyped" ? null : "button",
    );
    let requests = 0;
    for (const how of ["click", "dblclick", "enter"] as const) {
      const text = `${holding(`${variant} ${how}`)}`;
      const sentBefore = yield* emitted(page);
      yield* typeMessage(page, text);
      if (how === "enter") {
        yield* promise(() => button.focus());
        for (let down = 0; down < 4; down += 1) yield* promise(() => page.keyboard.down("Enter"));
        yield* promise(() => page.keyboard.up("Enter"));
      } else
        yield* promise(() => button.click({ clickCount: how === "dblclick" ? 2 : 1, delay: 20 }));
      yield* pause(page, 2_000);
      requests += 1;
      expect({ variant, how, requests: home.requests.length }).toStrictEqual({
        variant,
        how,
        requests,
      });
      expect(yield* userMessages(page, `${variant} ${how}`)).toBe(1);
      expect(yield* inputsOf(script, `${variant} ${how}`)).toBe(1);
      expect(yield* promise(() => button.innerText())).toBe("Stop");
      expect((yield* emitted(page)) - sentBefore).toBeGreaterThanOrEqual(
        variant === "twice" ? 2 : 1,
      );
      yield* promise(() => button.click());
      yield* settled(
        promise(() => button.innerText()),
        (name) => name === "Send",
      );
    }
  });

const stopsFromFallback = (
  storage: Record<string, string>,
  send: (page: Page) => Effect.Effect<void>,
) =>
  Effect.gen(function* () {
    const { home, page } = yield* opened(enabled("row-traps-ui"), storage);
    yield* send(page);
    yield* pause(page, 1_500);
    expect(home.requests.length).toBe(1);
    const stop = page.locator("button[data-stop]");
    yield* promise(() => stop.waitFor({ timeout: 10_000 }));
    yield* promise(() => stop.click());
    yield* settled(
      promise(() => stop.count()),
      (count) => count === 0,
    );
    expect(home.requests.length).toBe(1);
    yield* typeMessage(page, "say: after");
    yield* promise(() => page.keyboard.press("Enter"));
    yield* promise(() =>
      page
        .locator('[aria-label="Conversation"]')
        .getByTestId("conversation-ui/row")
        .getByText("after", { exact: true })
        .waitFor({ timeout: 10_000 }),
    );
  });

const clicksSend = (page: Page) =>
  Effect.gen(function* () {
    yield* typeMessage(page, holding("a"));
    yield* promise(() => page.getByRole("button", { name: "Send", exact: true }).click());
  });

const pressesEnter = (page: Page) =>
  Effect.gen(function* () {
    yield* typeMessage(page, holding("a"));
    yield* promise(() => page.keyboard.press("Enter"));
  });

const narrow = (window: Window, width: number) =>
  Effect.gen(function* () {
    const { page } = window;
    if (yield* promise(() => sidebar(window).isVisible()))
      yield* promise(() => sidebarToggle(window).click());
    yield* promise(() => page.setViewportSize({ width, height: 800 }));
    yield* promise(() => page.waitForFunction((w) => innerWidth === w, width));
    // The dock lays its tabs out again a moment after the viewport changed, later on a slow machine.
    yield* promise(() =>
      page
        .waitForFunction(
          () => (document.querySelector("form")?.getBoundingClientRect().right ?? 0) <= innerWidth,
          undefined,
          { timeout: 10_000 },
        )
        .catch(() => undefined),
    );
    yield* pause(page, 300);
  });

// The form's row: the box of each visible leaf, the form's own box and what sticks out of the page sideways.
const layoutOf = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const form = document.querySelector('[data-testid="composer-ui/form"]');
      const row = form?.querySelector('[data-testid="composer-ui/row"]');
      if (!form || !row) throw new Error("no row");
      const formBox = form.getBoundingClientRect();
      const leaves = [...row.querySelectorAll("button, label, [data-trap], [data-row-ui]")]
        .filter((each) => !each.closest("[role=dialog], [popover]"))
        .map((each) => {
          const box = each.getBoundingClientRect();
          return {
            name: (each.getAttribute("aria-label") ?? each.textContent ?? "").slice(0, 24),
            left: Math.round(box.left),
            right: Math.round(box.right),
            top: Math.round(box.top),
            width: Math.round(box.width),
          };
        })
        .filter(({ width }) => width > 0);
      return {
        page: document.documentElement.scrollWidth - document.documentElement.clientWidth,
        viewport: innerWidth,
        formLeft: Math.round(formBox.left),
        formRight: Math.round(formBox.right),
        rowOverflow: row.scrollWidth - row.clientWidth,
        height: Math.round(row.getBoundingClientRect().height),
        leaves,
      };
    }),
  );

const longModelName = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const label = document.querySelector('[data-testid="models-ui/chip-name"]');
      if (label?.firstChild)
        label.firstChild.textContent = "A very long model name that cannot fit in a row";
    }),
  );

const fits = (found: Effect.Success<ReturnType<typeof layoutOf>>) => {
  expect(found.page).toBeLessThanOrEqual(0);
  expect(found.formLeft).toBeGreaterThanOrEqual(0);
  expect(found.formRight).toBeLessThanOrEqual(found.viewport);
  expect(found.rowOverflow).toBeLessThanOrEqual(0);
  for (const leaf of found.leaves) {
    expect(leaf.left).toBeGreaterThanOrEqual(found.formLeft);
    expect(leaf.right).toBeLessThanOrEqual(found.formRight);
    expect(leaf.left).toBeGreaterThanOrEqual(0);
    expect(leaf.right).toBeLessThanOrEqual(found.viewport);
  }
};

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "6 minutes",
})("the composer's row in the desktop window", (it) => {
  for (const mode of ["mouse", "keyboard", "touch"] as const)
    it.effect(
      `shows the example plugin's row, and sends, stops, attaches and switches the model by ${mode}`,
      () =>
        Effect.gen(function* () {
          const { home, page, script } = yield* opened(enabled("row-ui"));
          yield* script("pico/loop/send", {
            session: s1,
            id: "01KDVDNAZ9GMVY4WD7SY5WV101",
            text: filling({ input: 4_000, cacheRead: 60_000 }),
          });
          yield* pause(page, 3_000);
          if (mode === "mouse") {
            const order = (yield* layoutOf(page)).leaves.map(({ name }) => name);
            expect(order[0]).toBe("Send");
            expect(order[1]).toBe("main");
            expect(order.at(-1)).toMatch(/^Model:/u);
            expect(order.some((name) => name.startsWith("Context window usage"))).toBe(false);
            expect(order).toContain("Attach");
          }
          const act = yield* actor(page, mode);
          const button = page.locator('[data-row-ui="send"]');
          const before = home.requests.length;
          yield* typeMessage(page, holding(mode));
          yield* act(button, '[data-row-ui="send"]', "Enter");
          yield* settled(
            promise(() => button.innerText()),
            (name) => name === "Stop",
          );
          yield* settled(
            Effect.sync(() => home.requests.length),
            (n) => n === before + 1,
          );
          // A second press on the same spot within the double-click interval is a double click, which the guard keeps from the view.
          yield* pause(page, 1_000);
          yield* act(button, '[data-row-ui="send"]', "Space");
          yield* settled(
            promise(() => button.innerText()),
            (name) => name === "Send",
          );
          const chooser = promise(() => page.waitForEvent("filechooser", { timeout: 30_000 }));
          const [picking] = yield* Effect.all(
            [
              chooser,
              act(
                page.locator("label").filter({ hasText: "Attach" }),
                'input[aria-label="Attach images"]',
                "Space",
              ),
            ],
            { concurrency: "unbounded" },
          );
          const buffer = Buffer.from(yield* drawn(quarters(40, 40)));
          yield* promise(() =>
            picking.setFiles({ name: "one.png", mimeType: "image/png", buffer }),
          );
          const images = page.getByLabel("Attached images").locator("img");
          yield* settled(
            promise(() => images.count()),
            (count) => count === 1,
          );
          const picker = page.getByRole("button", { name: /^Model: / });
          yield* act(picker, 'button[aria-label^="Model: "]', "Enter");
          const search = page.getByRole("combobox", { name: "Search models" });
          yield* promise(() => search.fill("opus 5.5"));
          if (mode === "keyboard") {
            yield* promise(() => page.keyboard.press("ArrowRight"));
            yield* promise(() => page.keyboard.press("ArrowLeft"));
            yield* promise(() => page.keyboard.press("Enter"));
          } else
            yield* act(
              page.getByTestId("models-ui/option").filter({ hasText: "Claude Opus 5.5" }),
              "",
              "Enter",
            );
          yield* promise(() =>
            page.getByRole("button", { name: /^Model: Claude Opus 5\.5/u }).waitFor(),
          );
          expect(yield* promise(() => images.count())).toBe(1);
          yield* typeMessage(page, holding(`${mode} again`));
          yield* act(button, '[data-row-ui="send"]', "Enter");
          yield* settled(
            promise(() => button.innerText()),
            (name) => name === "Stop",
          );
          yield* pause(page, 1_000);
          yield* act(button, '[data-row-ui="send"]', "Space");
          yield* settled(
            promise(() => button.innerText()),
            (name) => name === "Send",
          );
          expect(home.requests.length).toBe(before + 2);
        }),
      240_000,
    );

  it.effect(
    "sends once and stops nothing for a click, a double click and a held Enter on pico's own Send and on a plugin's, typed, untyped or emitting Pressed twice",
    () =>
      Effect.gen(function* () {
        yield* trapped("plain");
        yield* trapped("untyped");
        yield* trapped("twice");
      }),
    360_000,
  );

  it.effect(
    "sends once and stops nothing for a click, a double click and a held Enter on pico's own Send",
    () =>
      Effect.gen(function* () {
        const { home, page, script } = yield* opened("");
        const button = sendName(page);
        for (const how of ["click", "dblclick", "enter"] as const) {
          yield* typeMessage(page, holding(`own ${how}`));
          if (how === "enter") {
            yield* promise(() => button.focus());
            for (let down = 0; down < 4; down += 1)
              yield* promise(() => page.keyboard.down("Enter"));
            yield* promise(() => page.keyboard.up("Enter"));
          } else
            yield* promise(() =>
              button.click({ clickCount: how === "dblclick" ? 2 : 1, delay: 20 }),
            );
          yield* pause(page, 2_000);
          expect(yield* userMessages(page, `own ${how}`)).toBe(1);
          expect(yield* inputsOf(script, `own ${how}`)).toBe(1);
          expect(yield* promise(() => button.innerText())).toBe("Stop");
          yield* promise(() => button.click());
          yield* settled(
            promise(() => button.innerText()),
            (name) => name === "Send",
          );
        }
        expect(home.requests.length).toBe(3);
      }),
  );

  it.effect("stops from pico's own button when the plugin's send view throws at start", () =>
    stopsFromFallback({ "row-traps-send": "throw" }, clicksSend),
  );

  it.effect(
    "stops from pico's own button when the plugin's send view throws once the run is open",
    () => stopsFromFallback({ "row-traps-send": "throw-later" }, clicksSend),
  );

  it.effect("stops from pico's own button when the plugin's list holds nothing", () =>
    stopsFromFallback({ "row-traps-list": "empty" }, pressesEnter),
  );

  it.effect(
    "stops from pico's own button when the plugin's list drops Send and its send view draws nothing",
    () =>
      stopsFromFallback({ "row-traps-list": "nosend", "row-traps-send": "blank" }, pressesEnter),
  );

  it.effect("shows an item whose root is a button or an input with no children", () =>
    Effect.gen(function* () {
      const { page } = yield* opened(enabled("row-traps-ui"), { "row-traps-list": "bare" });
      for (const trap of ["bare", "field"]) {
        const box = yield* promise(() => page.locator(`[data-trap=${trap}]`).boundingBox());
        expect(box?.width).toBeGreaterThan(0);
        expect(box?.height).toBeGreaterThan(0);
      }
    }),
  );

  it.effect("attaches an image through pico's own label when the plugin's attach view throws", () =>
    Effect.gen(function* () {
      const { page } = yield* opened(enabled("row-traps-ui"), { "row-traps-attach": "throw" });
      const [chooser] = yield* Effect.all(
        [
          promise(() => page.waitForEvent("filechooser", { timeout: 30_000 })),
          promise(() =>
            page
              .locator("label")
              .filter({ has: page.locator('input[aria-label="Attach images"]') })
              .click(),
          ),
        ],
        { concurrency: "unbounded" },
      );
      const buffer = Buffer.from(yield* drawn(quarters(640, 400)));
      yield* promise(() => chooser.setFiles({ name: "harbor.png", mimeType: "image/png", buffer }));
      yield* settled(
        promise(() => page.getByLabel("Attached images").locator("img").count()),
        (count) => count === 1,
      );
    }),
  );

  it.effect("takes no room for items that draw an empty span, on the left or on the right", () =>
    Effect.gen(function* () {
      const positions = (list: Record<string, string>) =>
        Effect.gen(function* () {
          const { page } = yield* opened(enabled("row-traps-ui"), list);
          yield* pause(page, 1_000);
          const { leaves, height } = yield* layoutOf(page);
          const emptySpans = yield* promise(() => page.locator("form span:empty").count());
          return {
            emptySpans,
            height,
            leaves: leaves.map(({ name, left, right, top }) => ({ name, left, right, top })),
          };
        });
      const plain = yield* positions({});
      const hollow = yield* positions({ "row-traps-list": "hollow" });
      expect(plain.leaves.length).toBeGreaterThan(2);
      expect(hollow.emptySpans - plain.emptySpans).toBe(2);
      expect({ ...hollow, emptySpans: 0 }).toStrictEqual({ ...plain, emptySpans: 0 });
    }),
  );

  for (const [name, toml, storage, wraps] of [
    ["pico's own row with the meter", "", {}, false],
    ["the example plugin's row", enabled("row-ui"), {}, true],
    [
      "a row with every item, the meter and a long note",
      enabled("row-traps-ui"),
      { "row-traps-list": "full" },
      true,
    ],
    [
      "an item 400 px wide on each side",
      enabled("row-traps-ui"),
      { "row-traps-list": "wide" },
      true,
    ],
    [
      "six unshrinkable items on the left",
      enabled("row-traps-ui"),
      { "row-traps-list": "many" },
      true,
    ],
  ] as const)
    it.effect(
      `keeps ${name} inside the composer at 320 px with a long model name, with nothing cut off or scrolled`,
      () =>
        Effect.gen(function* () {
          const { page, script, window } = yield* opened(toml, storage);
          yield* script("pico/loop/send", {
            session: s1,
            id: "01KDVDNAZ9GMVY4WD7SY5WV101",
            text: filling({ input: 4_000, cacheRead: 60_000 }),
          });
          yield* pause(page, 3_000);
          const wide = yield* layoutOf(page);
          fits(wide);
          yield* narrow(window, 320);
          yield* longModelName(page);
          yield* pause(page, 300);
          const found = yield* layoutOf(page);
          fits(found);
          if (wraps) expect(found.height).toBeGreaterThan(wide.height);
          expect(found.leaves.some(({ name }) => /^(Send|Stop)$/u.test(name))).toBe(true);
          const model = found.leaves.find(({ name }) => name.startsWith("Model:"));
          expect(model?.width).toBeGreaterThan(0);
          if (name.includes("400 px"))
            expect(found.leaves.filter(({ name: each }) => each.startsWith("wide "))).toHaveLength(
              2,
            );
        }),
    );

  it.effect(
    "moves the right side of the example plugin's row as a whole to a line below Send when the composer is too narrow for both",
    () =>
      Effect.gen(function* () {
        const { page, window } = yield* opened(enabled("row-ui"));
        yield* narrow(window, 400);
        yield* longModelName(page);
        yield* pause(page, 300);
        const found = yield* layoutOf(page);
        fits(found);
        const at = (label: RegExp) => found.leaves.find(({ name }) => label.test(name));
        const send = at(/^Send$/u);
        const attach = at(/^Attach/u);
        const model = at(/^Model:/u);
        expect(at(/^main$/u)).toBeDefined();
        expect(at(/^main$/u)?.top).toBeLessThan(attach?.top ?? 0);
        expect(attach?.top).toBe(model?.top);
        expect(attach?.top).toBeGreaterThan(send?.top ?? Infinity);
      }),
  );

  it.effect(
    "draws the example plugin's row in the first frame of every composer opened after the first, with nothing of pico's own row in between",
    () =>
      Effect.gen(function* () {
        const { page, window } = yield* opened(enabled("row-ui"), {}, [s1, s2, s3]);
        yield* promise(() =>
          page.evaluate(() => {
            const frames: Array<string> = [];
            (globalThis as unknown as { __frames: Array<string> }).__frames = frames;
            const sample = () => {
              const row = document.querySelector('[data-testid="composer-ui/row"]');
              // The first of pico's own Attach label and the example plugin's own element says whose row this frame draws.
              const first = row?.querySelector("label, [data-row-ui]");
              const signature =
                first === null || first === undefined
                  ? undefined
                  : first.matches("label")
                    ? "pico"
                    : "example";
              if (signature !== undefined && frames.at(-1) !== signature) frames.push(signature);
              requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
          }),
        );
        yield* pause(page, 500);
        yield* pickSidebar(window, "Sessions");
        for (const session of [s2, s3, s1, s2, s3, s1]) {
          yield* promise(() => openerOf(sidebar(window), session).click());
          yield* promise(() => page.getByRole("textbox", { name: "Message" }).waitFor());
          yield* pause(page, 400);
        }
        const frames = yield* promise(() =>
          page.evaluate(() => (globalThis as unknown as { __frames: Array<string> }).__frames),
        );
        expect(frames.at(-1)).toBe("example");
        expect(frames.slice(1).filter((frame) => frame === "pico")).toStrictEqual([]);
      }),
  );
});
