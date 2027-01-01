// A window on a home whose model is the fake of test/pico.ts, with a session the test sends messages to
// by pico/loop/send and reads back by pico/transcript/read, as a script outside the window would.
import * as Effect from "effect/Effect";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "./electron.ts";
import { openFromTree, panels, promise, settled } from "./layout-window.ts";
import { endingCommands } from "./jobs.ts";
import { picoHomeWith, scriptOn, startDaemon } from "./pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };

interface Entry {
  readonly seq: number;
  readonly kind: string;
  readonly key: string | null;
  readonly data: Record<string, unknown>;
}

export const startRewindHome = (extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    yield* startDaemon(home);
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
    let sent = 0;
    const entries = Effect.map(
      script("pico/transcript/read", { session: s1, limit: 1000 }),
      (out) => (out as unknown as { readonly entries: ReadonlyArray<Entry> }).entries,
    );
    const runEnds = Effect.map(entries, (all) => all.filter(({ kind }) => kind === "run-end"));
    const runStarts = Effect.map(entries, (all) => all.filter(({ kind }) => kind === "run-start"));
    // Sends a message by pico/loop/send and answers its seq.
    const send = (text: string) =>
      Effect.map(
        script("pico/loop/send", {
          session: s1,
          id: `01KDVDNAZ9GMVY4WD7SY5WW${String(++sent).padStart(3, "0")}`,
          text,
        }),
        (out) => (out as { readonly seq: number }).seq,
      );
    // Sends a message and waits until the session has one more run that ended.
    const turn = (text: string) =>
      Effect.gen(function* () {
        const before = (yield* runEnds).length;
        const seq = yield* send(text);
        yield* settled(runEnds, (ends) => ends.length === before + 1, "30 seconds");
        return seq;
      });
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home.home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    return { home, script, project, window, entries, runEnds, runStarts, send, turn };
  });

export const openSession = (window: Window) => openFromTree(window, s1);

export const conversationOf = ({ page }: Window) => page.locator('[aria-label="Conversation"]');

const rowsIn = (conversation: Locator) => conversation.getByTestId("conversation-ui/row");

export const userRow = (conversation: Locator, text: string) =>
  rowsIn(conversation)
    .and(conversation.page().locator('[data-type="pico/conversation-ui/user"]'))
    .filter({ hasText: text });

export const fieldOf = ({ page }: Window) => page.locator("[data-message-field]");

export const fieldIsFocused = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => document.activeElement?.matches("[data-message-field]") === true),
  );

// The type of each top-level row of the conversation with its text, oldest first, dimmed ones marked.
export const shownRows = (conversation: Locator) =>
  promise(() =>
    rowsIn(conversation).evaluateAll((rows) =>
      rows.map((row) => {
        const type = (row.getAttribute("data-type") ?? "").split("/").at(-1);
        const whole = (row as HTMLElement).innerText.replace(/\s+/gu, " ").trim();
        const text = whole
          .replace(/^(User|Agent) /u, "")
          .replace(/ Edit$/u, "")
          .replace(/ \d+:\d\d [AP]M$/u, "");
        return `${type}${row.hasAttribute("data-dimmed") ? " (dimmed)" : ""}: ${text}`;
      }),
    ),
  );

// The last request the fake model got, as the role and text of each message.
export const lastRequest = (requests: ReadonlyArray<{ readonly body?: unknown }>) => {
  const { messages } = (requests.at(-1) as { readonly body: unknown }).body as {
    readonly messages: ReadonlyArray<{ readonly role: string; readonly content: unknown }>;
  };
  return messages.map(({ role, content }) => [
    role,
    typeof content === "string"
      ? content
      : (content as ReadonlyArray<{ readonly text?: string }>)
          .map(({ text }) => text ?? "")
          .join(""),
  ]);
};
