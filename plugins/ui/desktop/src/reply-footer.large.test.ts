import { expect, layer } from "@effect/vitest";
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
  openFromTree,
  panels,
  promise,
  resize,
  scrolledTo,
  settled,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { copiedIn, standInForClipboard } from "../test/session-menus.ts";

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

const enabled = (name: string) => `[plugins."${name}"]\nenabled = true\n`;

const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const reply = (content: ReadonlyArray<Schema.Json>): NewEntry => ({
  kind: "model-result",
  data: { _tag: "Reply", model, content, stop: "end", usage, seen: 1 },
});
const call = (id: string): Schema.Json => ({
  type: "call",
  id,
  name: "bash",
  input: { command: "ls" },
});

const firstText = "First **text**, with `code`";
const secondText = "## 第二\n\n```ts\nconst two = 2;\n```";
const thirdText = "Third text";

// A question answered by three texts around tool calls, one reply of tool calls only, and a run that ended.
const entries: ReadonlyArray<NewEntry> = [
  { kind: "model", key: "model", data: { model } },
  {
    kind: "input",
    key: "01KDVDNAZ9GMVY4WD7SY5WW002",
    data: { from: "pico/server", text: "fix login" },
  },
  { kind: "run-start", data: {} },
  reply([{ type: "text", text: firstText }, call("c1")]),
  { kind: "tool-result", data: { call: "c1", failed: false, text: "ok" } },
  reply([call("c2")]),
  { kind: "tool-result", data: { call: "c2", failed: false, text: "ok" } },
  reply([{ type: "text", text: secondText }, call("c3")]),
  { kind: "tool-result", data: { call: "c3", failed: false, text: "ok" } },
  reply([{ type: "text", text: thirdText }]),
  { kind: "run-end", data: { _tag: "Done" } },
];

const opened = (extraToml = "") =>
  Effect.gen(function* () {
    const { dir, home, release, env } = yield* picoHomeWith(extraToml);
    yield* startDaemon({ home, release, env });
    const script = yield* scriptOn(home);
    const project = `${dir}/demo`;
    yield* makeDirectory(project);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/transcript/create", { id: s1, cwd: project });
    yield* script("pico/transcript/write", { session: s1, entries });
    yield* script("pico/workspaces/open", { workspace, session: s1 });
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    const warnings: Array<string> = [];
    window.page.on("console", (message) => {
      if (message.text().includes(" WARN ")) warnings.push(message.text());
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    const conversation = window.page.locator('[aria-label="Conversation"]');
    const footers = conversation.locator("[data-footer]");
    yield* settled(
      promise(() => footers.count()),
      (count) => count === 3,
      "15 seconds",
    );
    yield* settled(
      promise(() => conversation.locator("[data-pending]").count()),
      (count) => count === 0,
      "15 seconds",
    );
    return { window, conversation, footers, warnings };
  });

const opacityOf = (footer: Locator) =>
  promise(() => footer.evaluate((each) => Number(getComputedStyle(each).opacity)));

const itemsOf = (footers: Locator) =>
  promise(() =>
    footers.evaluateAll((all) =>
      all.map((footer) =>
        [...footer.children].map((item) =>
          item.querySelector('button[aria-label="Copy"]') !== null
            ? "copy"
            : item.matches('button[aria-label="Usage"]')
              ? "usage"
              : item.matches("span:empty")
                ? "empty"
                : item.tagName === "TIME"
                  ? "time"
                  : (item.getAttribute("data-item") ?? item.tagName),
        ),
      ),
    ),
  );

// The footers of the three texts: the first two are not the last of their run, so they have no Usage button.
const underLast = <T>(earlier: T, last: T) => [earlier, earlier, last];

const tooltipOf = (time: Locator) =>
  promise(() => time.evaluate((el) => getComputedStyle(el, "::after").display));

// A keyboard focus: the key press makes the page treat the next focus as one from the keyboard.
const keyboardFocus = ({ page }: Window, target: Locator) =>
  promise(async () => {
    await page.keyboard.press("Shift");
    await target.focus();
  });

// What a touch screen reports to the page: no hover, and a coarse pointer.
const touch = ({ page }: Window) =>
  promise(async () => {
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await session.send("Emulation.setEmitTouchEventsForMouse", {
      enabled: true,
      configuration: "mobile",
    });
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the footer under each assistant text in the desktop window", (it) => {
  it.effect(
    "has a footer under each of three texts with its own text, shows the last one and reveals an earlier one on hover and focus, copies the exact text, and shows every footer where there is no hover",
    () =>
      Effect.gen(function* () {
        const { window, conversation, footers } = yield* opened();
        yield* standInForClipboard(window);
        expect(yield* itemsOf(footers)).toStrictEqual(
          underLast(["copy", "empty", "time"], ["copy", "usage", "time"]),
        );
        expect(
          yield* promise(() =>
            conversation
              .locator('li[data-type="pico/conversation-ui/steps"] [data-footer]')
              .count(),
          ),
        ).toBe(0);

        const [first, second, third] = [footers.nth(0), footers.nth(1), footers.nth(2)] as const;
        yield* scrolledTo(third);
        const lefts = yield* promise(() =>
          third.evaluate((footer) => {
            const at = (selector: string) =>
              footer.querySelector(selector)?.getBoundingClientRect().left ?? NaN;
            return [at('button[aria-label="Copy"]'), at('button[aria-label="Usage"]'), at("time")];
          }),
        );
        expect(lefts.every(Number.isFinite)).toBe(true);
        expect(lefts).toStrictEqual([...lefts].sort((a, b) => a - b));
        yield* scrolledTo(first);
        const gapBeforeTime = yield* promise(() =>
          first.evaluate((footer) => {
            const [copy, , time] = [...footer.children].map((item) => item.getBoundingClientRect());
            return (time?.left ?? 0) - (copy?.right ?? 0);
          }),
        );
        expect(gapBeforeTime).toBeCloseTo(2, 1);
        expect(yield* opacityOf(third)).toBe(1);
        yield* settled(opacityOf(first), (opacity) => opacity === 0);

        yield* promise(() => first.locator("xpath=..").hover());
        yield* settled(opacityOf(first), (opacity) => opacity === 1);
        expect(yield* opacityOf(second)).toBe(0);
        yield* promise(() => window.page.mouse.move(0, 0));
        yield* settled(opacityOf(first), (opacity) => opacity === 0);

        yield* keyboardFocus(window, second.getByRole("button", { name: "Copy" }));
        yield* settled(opacityOf(second), (opacity) => opacity === 1);
        expect(yield* opacityOf(first)).toBe(0);

        const status = second.getByRole("status");
        yield* promise(() => second.getByRole("button", { name: "Copy" }).press("Enter"));
        yield* settled(
          promise(() => status.textContent()),
          (text) => text === "Copied",
        );
        expect(yield* copiedIn(window)).toBe(secondText);
        yield* settled(
          promise(() => status.textContent()),
          (text) => text === "",
        );

        const time = first.locator("time");
        const label = yield* promise(() => time.getAttribute("aria-label"));
        expect(label).toMatch(/\d{4}/u);
        yield* keyboardFocus(window, first.getByRole("button", { name: "Copy" }));
        yield* settled(tooltipOf(time), (shown) => shown === "block");
        yield* promise(() => window.page.locator("[data-message-field]").first().focus());
        yield* settled(tooltipOf(time), (shown) => shown === "none");

        yield* touch(window);
        yield* settled(opacityOf(first), (opacity) => opacity === 1);
        expect(yield* opacityOf(second)).toBe(1);
        yield* scrolledTo(first);
        const size = yield* promise(() =>
          first.getByRole("button", { name: "Copy" }).evaluate((each) => each.clientHeight),
        );
        expect(size).toBe(40);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "runs user plugins written against the public api: one item after Time, Copy hidden and an item first, and a handler that throws or names a foreign type skipped with a warning",
    () =>
      Effect.gen(function* () {
        const { footers, warnings } = yield* opened(
          enabled("@acme/tide-ui") + enabled("@acme/dock-ui") + enabled("@acme/mist-ui"),
        );
        expect(yield* itemsOf(footers)).toStrictEqual(
          underLast(["berth", "empty", "time", "tide"], ["berth", "usage", "time", "tide"]),
        );
        const tide = yield* promise(() => footers.locator("[data-item=tide]").allTextContents());
        expect(tide.map((text) => text.split(" ").slice(0, 2).join(" "))).toStrictEqual([
          expect.stringMatching(/^tide \d+$/u),
          expect.stringMatching(/^tide \d+$/u),
          expect.stringMatching(/^tide \d+$/u),
        ]);
        expect(new Set(tide.map((text) => text.split(" ")[1])).size).toBe(3);
        yield* settled(
          Effect.sync(() => warnings),
          (all) => all.some((line) => line.includes("acme/mist-ui")),
        );
        expect(warnings.filter((line) => line.includes("acme/mist-ui")).join("\n")).toContain(
          "acme/tide-ui/level",
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows Copy and the time 2 px apart when pico/usage-ui is off",
    () =>
      Effect.gen(function* () {
        const off = yield* opened('[plugins."@usepico/usage-ui"]\nenabled = false\n');
        expect(yield* itemsOf(off.footers)).toStrictEqual(Array(3).fill(["copy", "time"]));
        yield* scrolledTo(off.footers.nth(0));
        const gapOff = yield* promise(() =>
          off.footers.nth(0).evaluate((footer) => {
            const [copy, time] = [...footer.children].map((item) => item.getBoundingClientRect());
            return (time?.left ?? 0) - (copy?.right ?? 0);
          }),
        );
        expect(gapOff).toBeCloseTo(2, 1);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps Copy and the Usage button when a user plugin drops the time item",
    () =>
      Effect.gen(function* () {
        const { footers } = yield* opened(enabled("@acme/lull-ui"));
        expect(yield* itemsOf(footers)).toStrictEqual(
          underLast(["copy", "empty"], ["copy", "usage"]),
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps the footer under a reply drawn by the assistant RowView a user plugin replaced, also when that plugin replaced the RowList",
    () =>
      Effect.gen(function* () {
        const { conversation, footers } = yield* opened(enabled("@acme/harbor-ui"));
        const replies = conversation.locator("[data-harbor-reply]");
        expect(yield* promise(() => replies.count())).toBe(3);
        expect(yield* promise(() => conversation.getByLabel("Harbor list").count())).toBe(1);
        expect(yield* itemsOf(footers)).toStrictEqual(
          underLast(["copy", "empty", "time"], ["copy", "usage", "time"]),
        );
        expect(
          yield* promise(() => conversation.locator("[data-harbor-reply] + [data-footer]").count()),
        ).toBe(3);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "after a mouse click on Copy hides the earlier footer and the full time again once the pointer leaves, and keeps the footer while an alert is in it",
    () =>
      Effect.gen(function* () {
        const { window, footers } = yield* opened();
        yield* standInForClipboard(window);
        const [first, second] = [footers.nth(0), footers.nth(1)] as const;
        yield* promise(() => first.getByRole("button", { name: "Copy" }).click());
        yield* settled(
          promise(() => first.getByRole("status").textContent()),
          (text) => text === "Copied",
        );
        expect(yield* copiedIn(window)).toBe(firstText);
        const button = first.getByRole("button", { name: "Copy" });
        yield* promise(() => window.page.mouse.move(0, 0));
        yield* settled(opacityOf(first), (opacity) => opacity === 0);
        expect(yield* promise(() => button.evaluate((b) => b.matches(":focus")))).toBe(true);
        expect(yield* tooltipOf(first.locator("time"))).toBe("none");

        yield* promise(() =>
          window.page.evaluate(() => {
            navigator.clipboard.writeText = () => Promise.reject(new Error("refused"));
          }),
        );
        yield* promise(() => second.getByRole("button", { name: "Copy" }).click());
        yield* settled(
          promise(() => second.getByRole("alert").count()),
          (count) => count === 1,
        );
        yield* promise(() => window.page.mouse.move(0, 0));
        yield* Effect.sleep("600 millis");
        expect(yield* opacityOf(second)).toBe(1);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows the full time inside a 460 px window without a horizontal scrollbar",
    () =>
      Effect.gen(function* () {
        const { window, footers } = yield* opened();
        yield* resize(window, 460, 700);
        const first = footers.nth(0);
        const overflow = () =>
          promise(() =>
            first.evaluate((footer) => {
              const wide: Array<string> = [];
              for (let each = footer.parentElement; each !== null; each = each.parentElement)
                if (
                  each.scrollWidth > each.clientWidth + 1 &&
                  getComputedStyle(each).overflowX !== "visible"
                )
                  wide.push(each.tagName);
              return wide;
            }),
          );
        yield* settled(overflow(), (wide) => wide.length === 0);
        const time = first.locator("time");
        yield* promise(() => time.hover());
        yield* settled(tooltipOf(time), (shown) => shown === "block");
        expect(yield* overflow()).toStrictEqual([]);
        const fits = yield* promise(() =>
          time.evaluate((el) => {
            const footer = el.closest("[data-footer]") as HTMLElement;
            const popup = Number.parseFloat(getComputedStyle(el, "::after").width);
            return popup <= footer.getBoundingClientRect().width + 0.5;
          }),
        );
        expect(fits).toBe(true);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps the full time inside a 460 px footer that holds an alert, without covering the alert",
    () =>
      Effect.gen(function* () {
        const { window, footers } = yield* opened();
        yield* resize(window, 460, 700);
        const first = footers.nth(0);
        yield* promise(() =>
          window.page.evaluate(() => {
            navigator.clipboard.writeText = () => Promise.reject(new Error("refused"));
          }),
        );
        yield* promise(() => first.getByRole("button", { name: "Copy" }).click());
        yield* settled(
          promise(() => first.getByRole("alert").count()),
          (count) => count === 1,
        );
        const time = first.locator("time");
        yield* promise(() => time.hover());
        yield* settled(tooltipOf(time), (shown) => shown === "block");
        const placed = yield* promise(() =>
          first.evaluate((footer) => {
            const popup = footer.querySelector("time");
            const alert = footer.querySelector('[role="alert"]');
            if (popup === null || alert === null) return null;
            const style = getComputedStyle(popup, "::after");
            const box = footer.getBoundingClientRect();
            const left = box.left + Number.parseFloat(style.left);
            const top = box.top + Number.parseFloat(style.top || "0");
            const a = alert.getBoundingClientRect();
            return {
              width: Number.parseFloat(style.width),
              footerWidth: box.width,
              popupTop: top,
              left,
              alertBottom: a.bottom,
              wide: [footer.parentElement, document.scrollingElement].some(
                (el) => el !== null && el.scrollWidth > el.clientWidth + 1,
              ),
            };
          }),
        );
        expect(placed).not.toBeNull();
        expect(placed?.wide).toBe(false);
        expect(placed?.width).toBeLessThanOrEqual((placed?.footerWidth ?? 0) + 0.5);
        expect(placed?.popupTop).toBeGreaterThanOrEqual(placed?.alertBottom ?? Infinity);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "hides and reveals the footers of a list a user plugin draws itself, which renders RowFooter in its own element",
    () =>
      Effect.gen(function* () {
        const { conversation, footers } = yield* opened(enabled("@acme/quay-ui"));
        expect(yield* promise(() => conversation.getByLabel("Quay list").count())).toBe(1);
        expect(
          yield* promise(() => conversation.locator("[data-quay-row] > [data-footer]").count()),
        ).toBe(3);
        yield* settled(opacityOf(footers.first()), (opacity) => opacity === 0);
        expect(yield* opacityOf(footers.nth(2))).toBe(1);
        yield* promise(() => footers.first().locator("xpath=..").hover());
        yield* settled(opacityOf(footers.first()), (opacity) => opacity === 1);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "takes no room for a footer whose items were all dropped, and leaves the rows 16 px apart, and keeps the footer 6 px under its text and 28 px high",
    () =>
      Effect.gen(function* () {
        const empty = yield* opened(enabled("@acme/empty-ui"));
        const gap = (footers: Locator) =>
          promise(() =>
            footers.first().evaluate((footer) => {
              const row = footer.parentElement;
              const next = row?.nextElementSibling;
              return {
                height: footer.getBoundingClientRect().height,
                display: getComputedStyle(footer).display,
                toNext:
                  next === undefined || next === null || row === null
                    ? null
                    : next.getBoundingClientRect().top - row.getBoundingClientRect().bottom,
              };
            }),
          );
        const dropped = yield* gap(empty.footers);
        expect(dropped).toStrictEqual({ height: 0, display: "none", toNext: expect.any(Number) });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "measures a footer as 28 px high, 6 px under its text, with 16 px to the next row",
    () =>
      Effect.gen(function* () {
        const { footers } = yield* opened();
        yield* scrolledTo(footers.first());
        const measured = yield* promise(() =>
          footers.first().evaluate((footer) => {
            const row = footer.parentElement;
            const text = footer.previousElementSibling;
            const next = row?.nextElementSibling;
            return {
              height: footer.getBoundingClientRect().height,
              below:
                footer.getBoundingClientRect().top - (text?.getBoundingClientRect().bottom ?? 0),
              toNext:
                (next?.getBoundingClientRect().top ?? 0) - footer.getBoundingClientRect().bottom,
            };
          }),
        );
        expect(measured).toStrictEqual({ height: 28, below: 6, toNext: 16 });
      }).pipe(Effect.scoped),
    180_000,
  );
  it.effect(
    "keeps an expanded panel above a later row, an opened steps row and a later hovered footer",
    () =>
      Effect.gen(function* () {
        const { window, conversation, footers } = yield* opened(enabled("@acme/panel-ui"));
        yield* resize(window, 1000, 1400);
        const [first, second] = [footers.nth(0), footers.nth(1)] as const;
        const steps = conversation.locator('li[data-type="pico/conversation-ui/steps"]').first();
        yield* promise(() => steps.getByRole("button", { name: /^Worked for/u }).click());
        yield* promise(() => steps.getByRole("button", { name: "bash" }).first().waitFor());
        yield* promise(() => first.getByRole("button", { name: "Panel" }).click());
        yield* settled(
          promise(() => first.locator("[data-panel]").count()),
          (count) => count === 1,
        );
        yield* promise(async () => {
          const box = await second.boundingBox();
          if (box === null) throw new Error("the second footer has no box");
          await window.page.mouse.move(box.x + box.width - 20, box.y + box.height / 2);
        });
        yield* settled(opacityOf(second), (opacity) => opacity === 1);
        const covered = () =>
          promise(() =>
            first.locator("[data-panel]").evaluate((panel) => {
              const box = panel.getBoundingClientRect();
              let total = 0;
              let away = 0;
              for (let i = 0; i < 10; i++)
                for (let j = 0; j < 10; j++) {
                  const x = box.left + ((i + 0.5) * box.width) / 10;
                  const y = box.top + ((j + 0.5) * box.height) / 10;
                  if (y >= panel.ownerDocument.documentElement.clientHeight) continue;
                  total++;
                  const hit = document.elementFromPoint(x, y);
                  if (hit === null || !panel.contains(hit)) away++;
                }
              return { total, away };
            }),
          );
        const { total, away } = yield* covered();
        expect(total).toBeGreaterThan(50);
        expect(away).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps a footer whose only item is a labelled button with no children",
    () =>
      Effect.gen(function* () {
        const { footers } = yield* opened(enabled("@acme/mark-ui"));
        yield* scrolledTo(footers.first());
        expect(
          yield* promise(() =>
            footers.first().evaluate((f) => ({
              display: getComputedStyle(f).display,
              height: f.getBoundingClientRect().height,
            })),
          ),
        ).toStrictEqual({ display: "flex", height: 28 });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps the rows above a footer where they were when a new text is written into the open session",
    () =>
      Effect.gen(function* () {
        const { dir, home, release, env } = yield* picoHomeWith();
        yield* startDaemon({ home, release, env });
        const script = yield* scriptOn(home);
        const project = `${dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/transcript/create", { id: s1, cwd: project });
        yield* script("pico/transcript/write", { session: s1, entries: entries.slice(0, -2) });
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
          (count) => count === 2,
          "15 seconds",
        );
        yield* settled(
          promise(() => conversation.locator("[data-pending]").count()),
          (count) => count === 0,
          "15 seconds",
        );
        const tops = () =>
          promise(() =>
            conversation.locator("li").evaluateAll((items) => {
              const top = items[0]?.getBoundingClientRect().top ?? 0;
              return items.map(
                (li) => Math.round((li.getBoundingClientRect().top - top) * 10) / 10,
              );
            }),
          );
        const before = yield* tops();
        yield* script("pico/transcript/write", {
          session: s1,
          entries: [reply([{ type: "text", text: "A fourth text" }])],
        });
        yield* settled(
          promise(() => footers.count()),
          (count) => count === 3,
          "15 seconds",
        );
        yield* settled(
          promise(() => conversation.locator("[data-pending]").count()),
          (count) => count === 0,
          "15 seconds",
        );
        const after = yield* tops();
        expect(after.slice(0, before.length)).toStrictEqual(before);
      }).pipe(Effect.scoped),
    180_000,
  );
});
