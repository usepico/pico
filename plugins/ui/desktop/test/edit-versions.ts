// Helpers of the slow tests of editing a message in place and turning between its versions.
import * as Effect from "effect/Effect";
import type { Locator } from "playwright";
import type { Window } from "./electron.ts";
import { promise, settled } from "./layout-window.ts";
import { replyTo } from "./pico.ts";
import { userRow } from "./rewind-home.ts";

const shotsDir = process.env.EDIT_VERSIONS_SHOTS;

// The field at the bottom of the window, whether or not it is folded.
export const bottomFieldOf = ({ page }: Window) =>
  page.getByTestId("composer-ui/form").locator('[role="textbox"]');

// The field of the edit that is open in a message.
export const editFieldOf = ({ page }: Window) => page.getByTestId("composer-ui/edit-field");

// A picture of the window, when EDIT_VERSIONS_SHOTS names a folder for it.
export const shot = ({ page }: Window, name: string) =>
  shotsDir === undefined
    ? Effect.void
    : promise(async () => {
        await page.screenshot({ path: `${shotsDir}/${name}.png` });
      });

// Each top-level row of the conversation as "type: text [n/m]", the text of a message being the text of its
// bubble, edit field or unsent bubble, and "(editing)" or "(unsent)" after the type for the last two.
export const shape = (conversation: Locator) =>
  promise(() =>
    conversation.getByTestId("conversation-ui/row").evaluateAll((rows) =>
      rows.map((row) => {
        const type = (row.getAttribute("data-type") ?? "").split("/").at(-1);
        const position = row.querySelector('[data-testid="rewind-ui/position"]')?.textContent;
        const editing = row.querySelector<HTMLElement>('[data-testid="composer-ui/edit-field"]');
        const unsent = row.querySelector<HTMLElement>('[data-testid="composer-ui/unsent-bubble"]');
        const bubble = row.querySelector<HTMLElement>(
          '[data-testid="conversation-ui/user-bubble"]',
        );
        const text =
          type === "user"
            ? (editing ?? unsent ?? bubble)?.innerText
            : (row as HTMLElement).innerText
                .replace(/^Agent\s+/u, "")
                .replace(
                  /The conversation went back to an earlier point\.[\s\S]*?about it\.\s+/u,
                  "",
                )
                .replace(/\s*\d+:\d\d [AP]M\s*$/u, "");
        const mark = editing ? " (editing)" : unsent ? " (unsent)" : "";
        return `${type}${mark}: ${(text ?? "").replace(/\s+/gu, " ").trim()}${position ? ` [${position.trim()}]` : ""}`;
      }),
    ),
  );

export const untilShape = (conversation: Locator, expected: ReadonlyArray<string>) =>
  settled(
    shape(conversation),
    (rows) => JSON.stringify(rows) === JSON.stringify(expected),
    "30 seconds",
  );

export const user = (text: string, pager?: string, mark = "") =>
  `user${mark}: ${text}${pager === undefined ? "" : ` [${pager}]`}`;
export const reply = (text: string) => `assistant: ${replyTo(text)}`;

// Presses Edit on a message and waits until the edit has the focus.
export const pressEdit = (window: Window, conversation: Locator, text: string) =>
  Effect.gen(function* () {
    yield* promise(() => userRow(conversation, text).hover());
    yield* promise(() => userRow(conversation, text).getByTestId("rewind-ui/edit").click());
    yield* settled(
      promise(() => editFieldOf(window).evaluate((e) => e === document.activeElement)),
      (focused) => focused,
    );
  });
