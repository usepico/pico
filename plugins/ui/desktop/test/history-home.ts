// A home with the workspace harbor and sessions whose messages hold known words, and what a person sees of the
// search box's Messages group and of the conversation it opens.
import * as Effect from "effect/Effect";
import type { Window } from "./electron.ts";
import { promise } from "./layout-window.ts";
import { homeWithSessions, sessions } from "./palette-home.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
export const longSession = "01KDVDNA006WS0A7AS7VS1T4S4";
export const childSession = "01KDVDNA006WS0A7AS7VS1T4S5";

const reply = (text: string) => ({
  kind: "model-result",
  data: {
    _tag: "Reply",
    model,
    content: [{ type: "text", text }],
    stop: "end",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    seen: 1,
  },
});
const said = (text: string) => ({ kind: "input", data: { from: "pico/server", text } });

export const homeWithMessages = Effect.gen(function* () {
  const made = yield* homeWithSessions();
  const { script } = made;
  const write = (session: string, entries: ReadonlyArray<unknown>) =>
    script("pico/transcript/write", { session, entries } as never);
  yield* write(sessions.layout[0], [
    said("the tide chart is stale"),
    reply("Fixed the layout test."),
  ]);
  yield* write(sessions.tide[0], [
    said("查一下潮汐表"),
    reply("Checked the tide chart this morning."),
  ]);
  yield* script("pico/loop/create", { id: longSession, cwd: made.home.dir, model });
  yield* script("pico/workspaces/open", { workspace: made.workspace ?? "", session: longSession });
  yield* script("pico/titles/set", { session: longSession, title: "Long lighthouse log" });
  yield* write(longSession, [said("the harbor log opens")]);
  for (let batch = 0; batch < 4; batch++)
    yield* write(
      longSession,
      Array.from({ length: 500 }, (_, n) =>
        batch === 0 && n === 100
          ? said("the lighthouse beam needs oiling")
          : n % 2 === 0
            ? said(`note ${batch * 500 + n}`)
            : reply(`logged ${batch * 500 + n}`),
      ),
    );
  yield* script("pico/sessions/spawn", {
    prompt: "the tide chart for the child",
    cwd: made.home.dir,
    session: sessions.tide[0],
    id: childSession,
  });
  return made;
});

export const typeInBox = ({ page }: Window, text: string) =>
  promise(() => page.getByRole("combobox", { name: "Search" }).fill(text));

// The row of the conversation whose text holds the words, as where it stands in the scroller: how far its middle
// is from the scroller's middle, and whether any of it is in view.
export const standing = ({ page }: Window, session: string, words: string) =>
  promise(() =>
    page.evaluate(
      ({ session, words }) => {
        const section = document.querySelector(`section[aria-label="Session ${session}"]`);
        const scroller = section?.querySelector('[aria-label="Conversation"]');
        const row = [...(scroller?.querySelectorAll("li[data-seqs]") ?? [])].find((each) =>
          each.textContent?.includes(words),
        );
        if (scroller === null || scroller === undefined || row === undefined) return null;
        const view = scroller.getBoundingClientRect();
        const box = row.getBoundingClientRect();
        return {
          off: Math.round(box.top + box.height / 2 - (view.top + view.height / 2)),
          visible: box.bottom > view.top && box.top < view.bottom,
          marked: row.hasAttribute("data-arrived"),
        };
      },
      { session, words },
    ),
  );
