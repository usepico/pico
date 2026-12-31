import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Page } from "playwright";
import { vi } from "vitest";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { drawn, quarters } from "@usepico/images/testing";
import { attach } from "../test/drafts.ts";
import {
  openFromTree,
  panels,
  pickSidebar,
  promise,
  sessionRow,
  settled,
} from "../test/layout-window.ts";
import { FirstParty, filling, holding, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

vi.setConfig({ testTimeout: 300_000 });

const [s1, s2, s3] = [
  "01KDVDNA006WS0A7AS7VS1T4S1",
  "01KDVDNA006WS0A7AS7VS1T4S2",
  "01KDVDNA006WS0A7AS7VS1T4S3",
];
const haiku = { provider: "anthropic", model: "claude-haiku-4-5" };

const enabled = (...folders: ReadonlyArray<string>) =>
  folders.map((folder) => `[plugins."@acme/${folder}"]\nenabled = true\n`).join("\n");

// Opens the window on a session of a workspace, after setting the page's localStorage, which the fixtures read
// when the page loads.
const opened = (
  toml: string,
  storage: Readonly<Record<string, string>> = {},
  sessions: ReadonlyArray<string> = [s1],
) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(toml);
    yield* startDaemon(home);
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
    return { home, script, window, page, project };
  });

const sendName = (page: Page) => page.getByRole("button", { name: /^(Send|Stop|Stopping)$/u });

const typeMessage = (page: Page, text: string) =>
  Effect.gen(function* () {
    const field = page.getByRole("textbox", { name: "Message" });
    yield* promise(() => field.click());
    yield* promise(() => page.keyboard.type(text));
    yield* settled(
      promise(() => field.innerText()),
      (value) => value.includes(text),
    );
  });

const pause = (page: Page, ms: number) => promise(() => page.waitForTimeout(ms));

const userMessages = (page: Page, text: string) =>
  promise(async () => {
    const conversation = await page.locator('[aria-label="Conversation"]').innerText();
    return conversation.split(text).length - 1;
  });

const emitted = (page: Page) =>
  promise(() => page.evaluate(() => Number(localStorage.getItem("row-traps-emitted") ?? 0)));

const trapped = (variant: "plain" | "untyped" | "twice") =>
  Effect.gen(function* () {
    const { home, page } = yield* opened(enabled("row-traps-ui"), { "row-traps-send": variant });
    const button = sendName(page);
    yield* promise(() => button.waitFor());
    expect(yield* promise(() => button.getAttribute("type"))).toBe(
      variant === "untyped" ? null : "button",
    );
    let requests = 0;
    for (const [at, how] of (["click", "dblclick", "enter"] as const).entries()) {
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
      expect(yield* promise(() => button.innerText())).toBe("Stop");
      expect((yield* emitted(page)) - sentBefore).toBe(variant === "twice" ? 2 : 1);
      yield* promise(() => button.click());
      yield* settled(
        promise(() => button.innerText()),
        (name) => name === "Send",
      );
      expect(at).toBeLessThan(3);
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
    const stop = page.getByRole("button", { name: "Stop", exact: true });
    yield* promise(() => stop.waitFor({ timeout: 10_000 }));
    yield* promise(() => stop.click());
    yield* settled(
      promise(() => stop.count()),
      (count) => count === 0,
    );
    expect(home.requests.length).toBe(1);
    yield* typeMessage(page, "say: after");
    yield* promise(() => page.keyboard.press("Enter"));
    yield* promise(() => page.getByText("after").last().waitFor({ timeout: 10_000 }));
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

const narrow = (page: Page, width: number) =>
  Effect.gen(function* () {
    const cdp = yield* promise(() => page.context().newCDPSession(page));
    yield* promise(() =>
      cdp.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false,
      }),
    );
    yield* promise(() => page.waitForFunction((w) => innerWidth === w, width));
    // The docks keep a panel at each side, so the composer's panel is about 150 px wide at 320 px. The composer
    // is given the width a phone gives it, the viewport less 8 px on each side.
    yield* promise(() =>
      page.evaluate(() => {
        const root = document.querySelector("form")?.parentElement;
        if (root)
          root.style.cssText +=
            ";position:fixed;left:8px;bottom:8px;width:304px;z-index:99;background:var(--background)";
      }),
    );
    yield* pause(page, 300);
  });

// The form's row: the box of each visible leaf, the form's own box and what sticks out of the page sideways.
const layoutOf = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const form = document.querySelector("form");
      const row = form?.lastElementChild;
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
      const label = document.querySelector("button[aria-label^='Model:'] span");
      if (label?.firstChild)
        label.firstChild.textContent = "A very long model name that cannot fit in a row";
    }),
  );

const fits = (found: Effect.Success<ReturnType<typeof layoutOf>>) => {
  expect(found.page).toBeLessThanOrEqual(0);
  expect(found.rowOverflow).toBeLessThanOrEqual(0);
  for (const leaf of found.leaves) {
    expect(leaf.left).toBeGreaterThanOrEqual(found.formLeft);
    expect(leaf.right).toBeLessThanOrEqual(found.formRight);
  }
};

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "6 minutes",
})("the composer's row in the desktop window", (it) => {
  it.effect(
    "shows the example plugin's row, and sends, stops, attaches and switches the model by mouse, by keyboard and by touch",
    () =>
      Effect.gen(function* () {
        const { home, page, script } = yield* opened(enabled("row-ui"));
        yield* script("pico/loop/send", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WD7SY5WV101",
          text: filling({ input: 4_000, cacheRead: 60_000 }),
        });
        yield* pause(page, 3_000);
        const found = yield* layoutOf(page);
        const order = found.leaves.map(({ name }) => name);
        expect(order[0]).toBe("Send");
        expect(order[1]).toBe("main");
        expect(order.at(-1)).toMatch(/^Model:/u);
        expect(order.some((name) => name.startsWith("Context window usage"))).toBe(false);
        expect(order).toContain("Attach");
        const button = sendName(page);
        const before = home.requests.length;
        yield* typeMessage(page, holding("mouse"));
        yield* promise(() => button.click());
        yield* settled(
          promise(() => button.innerText()),
          (name) => name === "Stop",
        );
        yield* settled(
          Effect.sync(() => home.requests.length),
          (n) => n === before + 1,
        );
        yield* promise(() => button.click());
        yield* settled(
          promise(() => button.innerText()),
          (name) => name === "Send",
        );
        yield* typeMessage(page, holding("keys"));
        yield* promise(() => page.keyboard.press("Tab"));
        const focused = yield* promise(() =>
          page.evaluate(() => document.activeElement?.textContent),
        );
        expect(focused).toBe("Send");
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(
          promise(() => button.innerText()),
          (name) => name === "Stop",
        );
        yield* promise(() => page.keyboard.press("Space"));
        yield* settled(
          promise(() => button.innerText()),
          (name) => name === "Send",
        );
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        yield* typeMessage(page, holding("touch"));
        const box = yield* promise(() => button.boundingBox());
        if (box === null) throw new Error("no send button");
        yield* promise(async () => {
          const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [at] });
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        });
        yield* settled(
          promise(() => button.innerText()),
          (name) => name === "Stop",
        );
        yield* settled(
          Effect.sync(() => home.requests.length),
          (n) => n === before + 3,
        );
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
        const { home, page } = yield* opened("");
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

  it.effect("attaches an image through pico's own label when the plugin's attach view throws", () =>
    Effect.gen(function* () {
      const { window } = yield* opened(enabled("row-traps-ui"), { "row-traps-attach": "throw" });
      yield* attach(window, "harbor.png", yield* drawn(quarters(640, 400)));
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
  ] as const)
    it.effect(
      `keeps ${name} inside the composer at 320 px with a long model name, with nothing cut off or scrolled`,
      () =>
        Effect.gen(function* () {
          const { page, script } = yield* opened(toml, storage);
          yield* script("pico/loop/send", {
            session: s1,
            id: "01KDVDNAZ9GMVY4WD7SY5WV101",
            text: filling({ input: 4_000, cacheRead: 60_000 }),
          });
          yield* pause(page, 3_000);
          const wide = yield* layoutOf(page);
          fits(wide);
          yield* narrow(page, 320);
          yield* longModelName(page);
          yield* pause(page, 300);
          const found = yield* layoutOf(page);
          fits(found);
          if (wraps) expect(found.height).toBeGreaterThan(wide.height);
          expect(found.leaves.some(({ name }) => /^(Send|Stop)$/u.test(name))).toBe(true);
          const model = found.leaves.find(({ name }) => name.startsWith("Model:"));
          expect(model?.width).toBeGreaterThan(0);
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
              const row = document.querySelector("form")?.lastElementChild;
              const first = row?.querySelector("button, label");
              if (first) {
                const signature = first.tagName === "LABEL" ? "pico" : "example";
                if (frames.at(-1) !== signature) frames.push(signature);
              }
              requestAnimationFrame(sample);
            };
            requestAnimationFrame(sample);
          }),
        );
        yield* pause(page, 500);
        yield* pickSidebar(window, "Sessions");
        for (const session of [s2, s3, s1, s2, s3, s1]) {
          yield* promise(() => sessionRow(window, session).first().click());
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
