// The transcript the footer tests open, and how they find a footer in the window.
import * as Schema from "effect/Schema";
import type { Locator } from "playwright";
import type { Window } from "./electron.ts";
import { promise } from "./layout-window.ts";
import type { TranscriptApi } from "@usepico/transcript/api";

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

export const footerId = "conversation-ui/row-footer";
export const timeId = "conversation-ui/footer-time";
export const rowId = "conversation-ui/row";

const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
export const reply = (content: ReadonlyArray<Schema.Json>): NewEntry => ({
  kind: "model-result",
  data: { _tag: "Reply", model, content, stop: "end", usage, seen: 1 },
});
const call = (id: string): Schema.Json => ({
  type: "call",
  id,
  name: "bash",
  input: { command: "ls" },
});

export const firstText = "First **text**, with `code`";
export const secondText = "## 第二\n\n```ts\nconst two = 2;\n```";
const thirdText = "Third text";
// What each of the three texts shows once drawn, to find the row that holds it.
export const drawn = { first: "First text", second: "第二", third: thirdText };

// A question answered by three texts around tool calls, one reply of tool calls only, and a run that ended.
export const entries: ReadonlyArray<NewEntry> = [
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

// The seq of the reply of tool calls only, which the first steps row lists: a fresh session numbers its entries from 1.
export const callsOnlySeq =
  entries.findIndex(
    ({ kind, data }) => kind === "model-result" && JSON.stringify(data).includes('"c2"'),
  ) + 1;

// The seq of the reply that holds the first text.
export const firstTextSeq =
  entries.findIndex(
    ({ kind, data }) => kind === "model-result" && JSON.stringify(data).includes("First **text**"),
  ) + 1;

// The footer under the assistant text that holds this text, and the row of that text.
export const rowOfText = (conversation: Locator, text: string) =>
  conversation
    .getByTestId(rowId)
    .and(conversation.page().locator(`[data-type="pico/conversation-ui/assistant"]`))
    .filter({ hasText: text });
export const footerUnder = (conversation: Locator, text: string) =>
  rowOfText(conversation, text).getByTestId(footerId);

export const opacityOf = (footer: Locator) =>
  promise(() => footer.evaluate((each) => Number(getComputedStyle(each).opacity)));

export const itemsOf = (footers: Locator) =>
  promise(() =>
    footers.evaluateAll(
      (all, time) =>
        all.map((footer) =>
          [...footer.children].map((item) =>
            item.querySelector('button[aria-label="Copy"]') !== null
              ? "copy"
              : item.matches('button[aria-label="Usage"]')
                ? "usage"
                : item.matches("span:empty")
                  ? "empty"
                  : item.matches(`time[data-testid="${time}"]`)
                    ? "time"
                    : (item.getAttribute("data-item") ?? item.tagName),
          ),
        ),
      timeId,
    ),
  );

// The footers of the three texts: the first two are not the last of their run, so they have no Usage button.
export const underLast = <T>(earlier: T, last: T) => [earlier, earlier, last];

export const tooltipOf = (time: Locator) =>
  promise(() => time.evaluate((el) => getComputedStyle(el, "::after").display));

// A keyboard focus: the key press makes the page treat the next focus as one from the keyboard.
export const keyboardFocus = ({ page }: Window, target: Locator) =>
  promise(async () => {
    await page.keyboard.press("Shift");
    await target.focus();
  });

// What a touch screen reports to the page: no hover, and a coarse pointer.
export const touch = ({ page }: Window) =>
  promise(async () => {
    const session = await page.context().newCDPSession(page);
    await session.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 });
    await session.send("Emulation.setEmitTouchEventsForMouse", {
      enabled: true,
      configuration: "mobile",
    });
  });
