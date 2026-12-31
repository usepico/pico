import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import {
  openFromTree,
  panels,
  promise,
  resize,
  scrolledTo,
  settled,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import {
  callsOnlySeq,
  drawn,
  entries,
  itemsOf,
  keyboardFocus,
  opacityOf,
  touch,
  tooltipOf,
  underLast,
  firstText,
  footerId,
  footerUnder,
  reply,
  rowId,
  rowOfText,
  secondText,
  timeId,
} from "../test/reply-footer-entries.ts";
import { copiedIn, standInForClipboard } from "../test/session-menus.ts";

const enabled = (name: string) => `[plugins."${name}"]\nenabled = true\n`;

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
    const footers = conversation.getByTestId(footerId);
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
              .getByTestId(rowId)
              .and(window.page.locator('[data-type="pico/conversation-ui/steps"]'))
              .getByTestId(footerId)
              .count(),
          ),
        ).toBe(0);

        const first = footerUnder(conversation, drawn.first);
        const second = footerUnder(conversation, drawn.second);
        const third = footerUnder(conversation, drawn.third);
        yield* scrolledTo(third);
        const lefts = yield* promise(() =>
          third.evaluate((footer, id) => {
            const at = (selector: string) =>
              footer.querySelector(selector)?.getBoundingClientRect().left ?? NaN;
            return [
              at('button[aria-label="Copy"]'),
              at('button[aria-label="Usage"]'),
              at(`[data-testid="${id}"]`),
            ];
          }, timeId),
        );
        expect(lefts.every(Number.isFinite)).toBe(true);
        expect(lefts).toStrictEqual([...lefts].sort((a, b) => a - b));
        yield* scrolledTo(first);
        const gapBeforeTime = yield* promise(() =>
          first.evaluate((footer, id) => {
            const copy = footer.querySelector('button[aria-label="Copy"]');
            const time = footer.querySelector(`[data-testid="${id}"]`);
            return (
              (time?.getBoundingClientRect().left ?? 0) - (copy?.getBoundingClientRect().right ?? 0)
            );
          }, timeId),
        );
        expect(gapBeforeTime).toBeCloseTo(2, 1);
        expect(yield* opacityOf(third)).toBe(1);
        yield* settled(opacityOf(first), (opacity) => opacity === 0);

        yield* promise(() => rowOfText(conversation, drawn.first).hover());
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

        const time = first.getByTestId(timeId);
        const label = yield* promise(() => time.getAttribute("aria-label"));
        expect(label).toMatch(/\d{4}/u);
        yield* keyboardFocus(window, first.getByRole("button", { name: "Copy" }));
        yield* settled(tooltipOf(time), (shown) => shown === "block");
        yield* promise(() => window.page.locator("[data-message-field]").focus());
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
        const first = footerUnder(off.conversation, drawn.first);
        yield* scrolledTo(first);
        const gapOff = yield* promise(() =>
          first.evaluate((footer, id) => {
            const copy = footer.querySelector('button[aria-label="Copy"]');
            const time = footer.querySelector(`[data-testid="${id}"]`);
            return (
              (time?.getBoundingClientRect().left ?? 0) - (copy?.getBoundingClientRect().right ?? 0)
            );
          }, timeId),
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
          yield* promise(() =>
            conversation.locator(`[data-harbor-reply] + [data-testid="${footerId}"]`).count(),
          ),
        ).toBe(3);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "after a mouse click on Copy hides the earlier footer and the full time again once the pointer leaves, and keeps the footer while an alert is in it",
    () =>
      Effect.gen(function* () {
        const { window, conversation } = yield* opened();
        yield* standInForClipboard(window);
        const first = footerUnder(conversation, drawn.first);
        const second = footerUnder(conversation, drawn.second);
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
        expect(yield* tooltipOf(first.getByTestId(timeId))).toBe("none");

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
        const { window, conversation } = yield* opened();
        yield* resize(window, 460, 700);
        const first = footerUnder(conversation, drawn.first);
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
        const time = first.getByTestId(timeId);
        yield* promise(() => time.hover());
        yield* settled(tooltipOf(time), (shown) => shown === "block");
        expect(yield* overflow()).toStrictEqual([]);
        const fits = yield* promise(() =>
          first.evaluate((footer, id) => {
            const el = footer.querySelector(`[data-testid="${id}"]`);
            if (el === null) return false;
            const popup = Number.parseFloat(getComputedStyle(el, "::after").width);
            return popup <= footer.getBoundingClientRect().width + 0.5;
          }, timeId),
        );
        expect(fits).toBe(true);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps the full time inside a 460 px footer that holds an alert, without covering the alert",
    () =>
      Effect.gen(function* () {
        const { window, conversation } = yield* opened();
        yield* resize(window, 460, 700);
        const first = footerUnder(conversation, drawn.first);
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
        const time = first.getByTestId(timeId);
        yield* promise(() => time.hover());
        yield* settled(tooltipOf(time), (shown) => shown === "block");
        const placed = yield* promise(() =>
          first.evaluate((footer, id) => {
            const popup = footer.querySelector(`[data-testid="${id}"]`);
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
          }, timeId),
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
        const { window, conversation, footers } = yield* opened(enabled("@acme/quay-ui"));
        expect(yield* promise(() => conversation.getByLabel("Quay list").count())).toBe(1);
        expect(
          yield* promise(() =>
            conversation.locator(`[data-quay-row] > [data-testid="${footerId}"]`).count(),
          ),
        ).toBe(3);
        const earlier = window.page
          .getByTestId(footerId)
          .and(window.page.locator('[data-footer="earlier"]'));
        const last = footers.and(window.page.locator('[data-footer="last"]'));
        const rows = conversation.locator("[data-quay-row]");
        const earlierRows = yield* promise(() => rows.filter({ has: earlier }).all());
        expect(earlierRows).toHaveLength(2);
        for (const row of earlierRows) {
          const footer = row.getByTestId(footerId);
          yield* settled(opacityOf(footer), (opacity) => opacity === 0);
          yield* promise(() => row.hover());
          yield* settled(opacityOf(footer), (opacity) => opacity === 1);
          yield* promise(() => window.page.mouse.move(0, 0));
        }
        expect(yield* opacityOf(last)).toBe(1);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "takes no room for a footer whose items were all dropped, and leaves the rows 16 px apart, and keeps the footer 6 px under its text and 28 px high",
    () =>
      Effect.gen(function* () {
        const empty = yield* opened(enabled("@acme/empty-ui"));
        const gap = (conversation: Locator) =>
          promise(() =>
            rowOfText(conversation, drawn.first).evaluate((row, id) => {
              const footer = row.querySelector(`[data-testid="${id}"]`);
              const next = row.nextElementSibling;
              if (footer === null) throw new Error("the row has no footer");
              return {
                height: footer.getBoundingClientRect().height,
                display: getComputedStyle(footer).display,
                toNext:
                  next === undefined || next === null || row === null
                    ? null
                    : next.getBoundingClientRect().top - row.getBoundingClientRect().bottom,
              };
            }, footerId),
          );
        const dropped = yield* gap(empty.conversation);
        expect(dropped).toStrictEqual({ height: 0, display: "none", toNext: expect.any(Number) });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "measures a footer as 28 px high, 6 px under its text, with 16 px to the next row",
    () =>
      Effect.gen(function* () {
        const { conversation } = yield* opened();
        const first = footerUnder(conversation, drawn.first);
        yield* scrolledTo(first);
        const measured = yield* promise(() =>
          rowOfText(conversation, drawn.first).evaluate((row, id) => {
            const footer = row.querySelector(`[data-testid="${id}"]`);
            if (footer === null) throw new Error("the row has no footer");
            const text = footer.previousElementSibling;
            const next = row?.nextElementSibling;
            return {
              height: footer.getBoundingClientRect().height,
              below:
                footer.getBoundingClientRect().top - (text?.getBoundingClientRect().bottom ?? 0),
              toNext:
                (next?.getBoundingClientRect().top ?? 0) - footer.getBoundingClientRect().bottom,
            };
          }, footerId),
        );
        expect(measured).toStrictEqual({ height: 28, below: 6, toNext: 16 });
      }).pipe(Effect.scoped),
    180_000,
  );
  it.effect(
    "keeps an expanded panel above a later row, an opened steps row and a later hovered footer",
    () =>
      Effect.gen(function* () {
        const { window, conversation } = yield* opened(enabled("@acme/panel-ui"));
        yield* resize(window, 1000, 1400);
        const first = footerUnder(conversation, drawn.first);
        const second = footerUnder(conversation, drawn.second);
        const steps = conversation
          .getByTestId(rowId)
          .and(
            window.page.locator(
              `[data-type="pico/conversation-ui/steps"][data-seqs~="${callsOnlySeq}"]`,
            ),
          );
        yield* promise(() =>
          steps.getByRole("button", { name: /^Worked for/u, includeHidden: true }).click(),
        );
        yield* settled(
          promise(() =>
            steps
              .getByRole("button", { name: "bash", includeHidden: true })
              .filter({ visible: true })
              .count(),
          ),
          (count) => count > 0,
          "30 seconds",
        );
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
        const { conversation } = yield* opened(enabled("@acme/mark-ui"));
        const first = footerUnder(conversation, drawn.first);
        yield* scrolledTo(first);
        expect(
          yield* promise(() =>
            first.evaluate((f) => ({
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
        const footers = conversation.getByTestId(footerId);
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
            conversation.getByTestId(rowId).evaluateAll((items) => {
              const anchor = items.find((li) => li.textContent?.includes("fix login"));
              const top = anchor?.getBoundingClientRect().top ?? 0;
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
