// A home with the workspace harbor and sessions whose messages hold known words, and what a person sees of the
// search box's Messages group and of the conversation it opens.
import * as Effect from "effect/Effect";
import { arrivingAttribute } from "@usepico/ui/client";
import type { Window } from "./electron.ts";
import { promise } from "./layout-window.ts";
import { addSessions, homeWithSessions, sessions } from "./palette-home.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const longSession = "01KDVDNA006WS0A7AS7VS1T4S4";
const childSession = "01KDVDNA006WS0A7AS7VS1T4S5";
const unreadSession = "01KDVDNA006WS0A7AS7VS1T4S6";
const shortSession = "01KDVDNA006WS0A7AS7VS1T4S7";

const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const reply = (text: string, steps: ReadonlyArray<unknown> = []) => ({
  kind: "model-result",
  data: {
    _tag: "Reply",
    model,
    content: [...steps, { type: "text", text }],
    stop: "end",
    usage,
    seen: 1,
  },
});
// A reply that thinks and runs a command before its text, as most replies do: its seq is in a steps row and in
// the row of its text.
const workedReply = (text: string) =>
  reply(text, [
    { type: "thinking", text: "The cache key leaves out the date." },
    { type: "call", id: "call1", name: "bash", input: { command: "grep -rn cache src/chart" } },
  ]);

// An input as pico/loop stores it: with the id its sender chose as the key.
let inputs = 0;
const said = (text: string) => ({
  kind: "input",
  key: `01KDVDNAZ9GMVY4WD7SY${String(++inputs).padStart(6, "0")}`,
  data: { from: "pico/server", text },
});
const runDone = [
  { kind: "run-start", data: {} },
  { kind: "run-end", data: { _tag: "Done" } },
];

// What a session writes when a run ends with the text.
export const endedRun = (text: string) => [runDone[0], reply(text), runDone[1]];

// The words a long conversation is searched by: what sits where, what it needs, and what its readings are called.
// A test that shares its home gives its conversations words no other test uses.
export interface Words {
  readonly place: string;
  readonly fix: string;
  readonly reading: string;
}
export const lighthouse: Words = { place: "lighthouse", fix: "oiling", reading: "Tide" };
export const beamOf = ({ place, fix }: Words) => `${place} beam needs ${fix}`;
export const lampOf = ({ place }: Words) => `${place} lamp needs a new bulb`;

const tideAt = (reading: string, n: number) =>
  `${reading} reading ${n}: ${(1 + (n % 7) / 4).toFixed(2)} m at ${String(6 + (n % 12)).padStart(2, "0")}:${String((n * 7) % 60).padStart(2, "0")}.`;

type Made = Pick<
  Effect.Success<ReturnType<typeof homeWithSessions>>,
  "home" | "script" | "workspace"
>;

const write = (made: Made, session: string, entries: ReadonlyArray<unknown>) =>
  made.script("pico/transcript/write", { session, entries } as never);

export const layoutTalk = (
  made: Made,
  session: string,
  ask = "The tide chart is stale on the harbor dashboard again. Can you find out why?",
  fixed = "It now refetches when the page regains focus.",
) =>
  write(made, session, [
    said(ask),
    workedReply(
      `Fixed the layout test: the chart cached its first response for ever, so it showed yesterday's table. ${fixed}`,
    ),
  ]);

export const tideTalk = (made: Made, session: string, chart = "tide", chinese = true) =>
  write(made, session, [
    ...(chinese ? [said("查一下潮汐表")] : []),
    reply(`Checked the ${chart} chart this morning: high water is at 07:42.`),
  ]);

// Makes the session, titled and opened in the workspace, and writes 2000 entries to it, two of which hold the words.
export const longTalk = (made: Made, session: string, words: Words) =>
  Effect.gen(function* () {
    yield* addSessions(made, [[session, `Long ${words.place} log`]]);
    yield* write(made, session, [said("Let's keep the harbor log in this conversation.")]);
    for (let batch = 0; batch < 4; batch++)
      yield* write(
        made,
        session,
        Array.from({ length: 500 }, (_, n) => {
          const at = batch * 500 + n;
          if (batch === 0 && n === 100)
            return said(
              `Remember that the ${words.place} beam needs ${words.fix} before the fog season.`,
            );
          if (batch === 2 && n === 250) return said(`Also, the ${lampOf(words)}.`);
          return n % 2 === 0 ? said(tideAt(words.reading, at)) : reply(`Logged reading ${at}.`);
        }),
      );
  });

// A session that ended a run after pico/unread started, so that its mark is unread.
export const unreadTalk = (
  made: Made,
  session: string,
  berth: string,
  title = "Berth for Saturday",
) =>
  Effect.gen(function* () {
    yield* addSessions(made, [[session, title]]);
    yield* write(made, session, [
      said(`Which ${berth} is free on Saturday?`),
      runDone[0],
      ...Array.from({ length: 40 }, (_, n) =>
        n % 2 === 0 ? workedReply(`Checked berth ${n}: taken.`) : said(`And berth ${n}?`),
      ),
      reply("Berth 41 is free on Saturday."),
      runDone[1],
    ]);
  });

// Three messages and a run that ended after pico/unread started: the whole conversation fits the view.
export const shortTalk = (made: Made, session: string, craft: string, title = "Tug for noon") =>
  Effect.gen(function* () {
    yield* addSessions(made, [[session, title]]);
    const Craft = craft.replace(/^./u, (first) => first.toUpperCase());
    yield* write(made, session, [
      said(`Good morning, the ${craft} desk is open.`),
      said(`Which ${craft} is free at noon?`),
      runDone[0],
      reply(`${Craft} 2 is free at noon.`),
      runDone[1],
    ]);
  });

// Every kind of session of this file with the words of its first test, in a home of its own, for tests of other
// files that need a home with many messages.
export const homeWithMessages = Effect.gen(function* () {
  const made = yield* homeWithSessions();
  yield* layoutTalk(made, sessions.layout[0]);
  yield* tideTalk(made, sessions.tide[0]);
  yield* longTalk(made, longSession, lighthouse);
  yield* made.script("pico/sessions/spawn", {
    prompt: "the tide chart for the child",
    cwd: made.home.dir,
    session: sessions.tide[0],
    id: childSession,
  });
  yield* unreadTalk(made, unreadSession, "mooring");
  yield* shortTalk(made, shortSession, "tugboat");
  return made;
});

export const typeInBox = ({ page }: Window, text: string) =>
  promise(() => page.getByRole("combobox", { name: "Search" }).fill(text));

// Records every row that gets data-arrived from now on, and the most rows marked at once, as the mark
// lasts 2.2 s and a slow machine can look after it went. Call it before the pick that is to be checked.
export const watchMarks = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const seen = { rows: [] as Element[], most: 0 };
      (globalThis as unknown as { __marks: typeof seen }).__marks = seen;
      new MutationObserver((changes) => {
        for (const { target } of changes)
          if (target instanceof Element && target.hasAttribute("data-arrived"))
            seen.rows.push(target);
        seen.most = Math.max(seen.most, document.querySelectorAll("[data-arrived]").length);
      }).observe(document, { attributes: true, attributeFilter: ["data-arrived"], subtree: true });
    }),
  );

// The row of the conversation whose text holds the words, as where it stands in the scroller: how far its middle
// is from the scroller's middle, whether any or all of it is in view, whether the scroller shows its end, its
// type, and how many rows are marked. everMarked and mostMarked come from watchMarks: whether this row was
// marked since it began, and the most rows marked at once.
export const standing = ({ page }: Window, session: string, words: string) =>
  promise(() =>
    page.evaluate(
      ({ session, words }) => {
        const seen = (globalThis as unknown as { __marks?: { rows: Element[]; most: number } })
          .__marks ?? { rows: [], most: 0 };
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
          marks: section?.querySelectorAll("[data-arrived]").length ?? 0,
          everMarked: seen.rows.includes(row),
          mostMarked: seen.most,
          type: row.getAttribute("data-type")?.split("/").at(-1) ?? "",
          whole: box.top >= view.top && box.bottom <= view.bottom,
          atEnd: Math.abs(scroller.scrollTop) < 2,
        };
      },
      { session, words },
    ),
  );

// Picks the row of the open search box that holds the words.
export const pickRow = ({ page }: Window, words: string) =>
  promise(() =>
    page
      .getByRole("dialog", { name: "Search" })
      .getByRole("option")
      .filter({ hasText: words })
      .evaluate((row) => (row as HTMLElement).click()),
  );

export interface ArrivingLog {
  readonly set: ReadonlyArray<number>;
  readonly removed: ReadonlyArray<number>;
  readonly shown: number | null;
}

// Records from now on, in performance.now() milliseconds, when the conversation of the session gets and loses
// its data-arriving attribute, and when a row of it first holds the words. Each change is a record of its own,
// so a set and a removal in one task count twice. Call it before the pick that is to be checked.
export const watchArriving = ({ page }: Window, session: string, words: string) =>
  promise(() =>
    page.evaluate(
      ({ session, words, name }) => {
        const log = { set: [] as number[], removed: [] as number[], shown: null as number | null };
        (globalThis as unknown as { __arriving: typeof log }).__arriving = log;
        const sectionOf = () => document.querySelector(`section[aria-label="Session ${session}"]`);
        new MutationObserver((changes) => {
          const now = performance.now();
          const mine = changes.filter(
            ({ type, target }) =>
              type === "attributes" &&
              target instanceof Element &&
              target.closest(`section[aria-label="Session ${session}"]`) !== null,
          );
          mine.forEach(({ oldValue, target }, at) => {
            if (oldValue === null) log.set.push(now);
            else {
              const next = mine.slice(at + 1).find((each) => each.target === target);
              const removed =
                next === undefined
                  ? !(target as Element).hasAttribute(name)
                  : next.oldValue === null;
              if (removed) log.removed.push(now);
            }
          });
          if (log.shown === null) {
            const rows = [...(sectionOf()?.querySelectorAll("li[data-seqs]") ?? [])];
            if (rows.some((row) => row.textContent?.includes(words))) log.shown = now;
          }
        }).observe(document, {
          attributes: true,
          attributeFilter: [name],
          attributeOldValue: true,
          subtree: true,
          childList: true,
        });
      },
      { session, words, name: arrivingAttribute },
    ),
  );

export const arrivingLog = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => (globalThis as unknown as { __arriving: ArrivingLog }).__arriving),
  );
