// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off
// A conversation of 120 turns in the desktop window, and what a test asks of where its reader stands.
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import { drawn, plain } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import type { TranscriptApi } from "@usepico/transcript/api";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, quit, type Window } from "./electron.ts";
import { openFromTree, panels, promise, settled } from "./layout-window.ts";
import { picoHomeWith, saying, scriptOn, startDaemon } from "./pico.ts";
import { readFile, writeFile } from "node:fs/promises";

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

export const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
export const turns = 120;
const base32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

const inputId = (n: number) =>
  `01KDVDNAZ9GMVY4WD7SY5W${[3, 2, 1, 0].map((at) => base32[(n >> (5 * at)) & 31]).join("")}`;

const reply = (text: string, extra: ReadonlyArray<Schema.Json> = []): NewEntry => ({
  kind: "model-result",
  data: {
    _tag: "Reply",
    model,
    content: [{ type: "text", text }, ...extra] as ReadonlyArray<Schema.Json>,
    stop: "end",
    usage,
    seen: 1,
  },
});

// Turn n is a question and an answer with a paragraph and a code block, and a picture in every 40th from 5; every eighth has a step between
// them, and every eighth from 6 has a reply of a text, a tool call and a text.
const turn = (
  n: number,
  word: string,
  split: boolean,
  picture: string,
): ReadonlyArray<NewEntry> => [
  {
    kind: "input",
    key: inputId(n),
    data: { from: "pico/server", text: `${word} ${n} about the harbor` },
  },
  { kind: "run-start", data: {} },
  ...(n % 8 === 3
    ? [
        reply(`Looking at step ${n}.`, [
          {
            type: "call",
            id: `c${n}`,
            name: "bash",
            input: { command: `ls dock-${n}` },
          },
        ]),
        {
          kind: "tool-result",
          data: { call: `c${n}`, failed: false, text: `dock-${n}` },
        } as NewEntry,
      ]
    : []),
  ...(split && n % 8 === 6
    ? [
        reply(`Split ${n} begins.`, [
          { type: "call", id: `s${n}`, name: "bash", input: { command: `ls quay-${n}` } },
          { type: "text", text: `Split ${n} ends with the tide tables.` },
        ]),
        {
          kind: "tool-result",
          data: { call: `s${n}`, failed: false, text: `quay-${n}` },
        } as NewEntry,
      ]
    : []),
  reply(
    `Answer ${n}${n % 40 === 5 ? `\n\n![harbor](${picture})` : ""}\n\nThe harbor master logged ship ${n} at the north pier, and the tide tables say it leaves at dusk with a full load.\n\n\`\`\`ts\nconst ship${n} = { pier: "north", load: ${n} };\nconsole.log(ship${n});\n\`\`\``,
  ),
  { kind: "run-end", data: { _tag: "Done" } },
];

const entriesOf = (word: string, split: boolean, picture: string): ReadonlyArray<NewEntry> =>
  Array.from({ length: turns }, (_, n) => turn(n, word, split, picture)).flat();

// A web server that answers the picture after a pause, each time it is asked.
const pictures = Effect.gen(function* () {
  const file = `${yield* tempDir}/late.png`;
  const png = yield* drawn(plain(300, 200));
  yield* promise(() => Bun.write(file, png));
  return yield* Effect.acquireRelease(
    Effect.sync(() => {
      const server = Bun.serve({
        port: 0,
        hostname: "127.0.0.1",
        fetch: async () => {
          await Bun.sleep(600);
          return new Response(Bun.file(file), {
            headers: {
              "content-type": "image/png",
              "cache-control": "no-store",
            },
          });
        },
      });
      return { server, web: `http://127.0.0.1:${server.port}` };
    }),
    ({ server }) => promise(() => server.stop(true)),
  );
});

export const scrollerOf = ({ page }: Window) =>
  page.locator('section[aria-label^="Session "] [aria-label="Conversation"]:visible');

const lastRow = `Answer ${turns - 1}`;

interface Filling {
  readonly script: Effect.Success<ReturnType<typeof scriptOn>>;
  readonly project: string;
  readonly web: string;
}

const started = (fill: (filling: Filling) => Effect.Effect<void, unknown, never>, ready: string) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    const daemon = yield* startDaemon(home);
    const { web } = yield* pictures;
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* makeDirectory(project);
    const { id: workspace } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* fill({ script, project, web });
    yield* script("pico/workspaces/open", { workspace, session: s1 });
    const userData = yield* tempDir;
    const release = yield* BuiltApp;
    const launch = () =>
      openApp(release, {
        userData,
        args: ["--home", home.home],
        env: envWith(home.dir),
      });
    const window = yield* launch();
    yield* settled(panels(window), (shown) => shown.length === 1, "20 seconds");
    yield* openFromTree(window, s1);
    yield* promise(() =>
      scrollerOf(window).getByText(ready, { exact: true }).waitFor({ timeout: 30_000 }),
    );
    return {
      home,
      daemon,
      script,
      window,
      launch,
      userData,
      web,
      project,
      workspace,
    };
  });

const conversationOf = (split: boolean) =>
  started(
    ({ script, project }) =>
      Effect.gen(function* () {
        const picture = `${project}/harbor.png`;
        const png = yield* drawn(plain(300, 200));
        yield* promise(() => Bun.write(picture, png));
        yield* script("pico/transcript/create", { id: s1, cwd: project });
        yield* script("pico/transcript/write", {
          session: s1,
          entries: entriesOf("Question", split, picture),
        });
      }),
    lastRow,
  );

// A window on a home with the conversation, and a way to open the app again on the same data.
export const setup = conversationOf(false);

// The same, with a reply of a text, a tool call and a text in every eighth turn from the sixth.
export const setupSplit = conversationOf(true);

const pagesTurns = 30;

// Pages that a reply embeds. The picture of one comes from the slow server with no size given, one grows
// 900 ms after it loads, and one is taller than the frame and does not scroll.
const pagesOf = (web: string): Readonly<Record<string, string>> => ({
  "late-image.html": `<body style="margin:0"><p>Tide picture</p><img src="${web}/late.png"></body>`,
  "grows.html": `<body style="margin:0"><div id="d" style="height:40px;background:#cde">Grows</div><script>setTimeout(() => { d.style.height = "500px"; }, 900)</script></body>`,
  "tall.html": `<body style="margin:0;overflow:hidden"><div style="height:3000px;background:linear-gradient(#abc,#def)">Tall page</div></body>`,
});

const fillerOf = (n: number) =>
  `Filler ${n}\n\nThe harbor master logged ship ${n} at the north pier, and the tide tables say it leaves at dusk.\n\n\`\`\`ts\nconst ship${n} = { pier: "north", load: ${n} };\n\`\`\``;

// A conversation made by the loop whose replies embed pages: turn 5 has a picture page, and turn 12 has
// pages one above the other, with a line of text the reader stands at after each.
export const setupPages = started(
  ({ script, project, web }) =>
    Effect.gen(function* () {
      yield* promise(async () => {
        for (const [name, text] of Object.entries(pagesOf(web)))
          await writeFile(`${project}/${name}`, text);
      });
      const page = (name: string) => `![${name}](${project}/${name}.html)`;
      yield* script("pico/loop/create", {
        id: s1,
        cwd: project,
        model: { provider: "anthropic", model: "claude-fable-5" },
      });
      for (let n = 0; n < pagesTurns; n++) {
        const text =
          n === 5
            ? `Pier 5\n\n${page("late-image")}\n\nAfter the picture 5`
            : n === 12
              ? `Pier 12\n\n${page("late-image")}\n\nReader same-row picture\n\n${page("grows")}\n\nReader grown page\n\n${page("tall")}\n\nReader below tall\n\n${fillerOf(12)}`
              : fillerOf(n);
        yield* script("pico/loop/send", { session: s1, id: inputId(n), text: saying(text) });
        yield* settled(
          script("pico/transcript/read", { session: s1, limit: 2000 }),
          (read) =>
            (read as { readonly entries: ReadonlyArray<{ readonly kind: string }> }).entries.filter(
              ({ kind }) => kind === "run-end",
            ).length ===
            n + 1,
          "30 seconds",
        );
      }
    }),
  `Filler ${pagesTurns - 1}`,
);

export interface Stand {
  // The seq and key of the first row that reaches below the top of the view, and how far its top is from that top.
  readonly seq: number;
  readonly key: string;
  readonly top: number;
  readonly scrollTop: number;
}

// Where the reader is: the row at the top of the view and the distance of its top from the view's top. It
// reads rows that a browser skips for being far from the view at the size it gives them now.
const standing = (window: Window) =>
  promise(() =>
    scrollerOf(window).evaluate((scroller): Stand | null => {
      const view = scroller.getBoundingClientRect().top;
      const rows = [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")].filter(
        (row) => row.parentElement?.closest("[data-seqs]") == null,
      );
      const row = rows.find((each) => each.getBoundingClientRect().bottom > view + 1);
      const seq = Number(row?.dataset["seqs"]?.split(" ")[0] ?? NaN);
      return row === undefined || Number.isNaN(seq)
        ? null
        : {
            seq,
            key: row.dataset["key"] ?? "",
            top: row.getBoundingClientRect().top - view,
            scrollTop: scroller.scrollTop,
          };
    }),
  );

// The view has not moved for 500 ms.
export const still = (window: Window) =>
  Effect.gen(function* () {
    let last = "";
    let same = 0;
    for (let tries = 0; tries < 200 && same < 5; tries++) {
      yield* Effect.sleep("100 millis");
      const now = JSON.stringify(yield* standing(window));
      same = now === last ? same + 1 : 0;
      last = now;
    }
    return (yield* standing(window)) as Stand;
  });

export const wheelBy = (window: Window, delta: number) =>
  promise(async () => {
    const box = await scrollerOf(window).boundingBox();
    if (box === null) throw new Error("the conversation has no box");
    await window.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await window.page.mouse.wheel(0, delta);
  });

// Scrolls up with the wheel until the view has gone `px` up from the end.
export const scrollUp = (window: Window, px: number) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 40; tries++) {
      const { scrollTop } = yield* still(window);
      const need = px + scrollTop;
      if (Math.abs(need) <= 2) return yield* still(window);
      yield* wheelBy(window, -need);
    }
    return yield* still(window);
  });

// Scrolls up with the wheel until the row at the top of the view is at or before `seq`.
export const scrollToSeq = (window: Window, seq: number) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 60; tries++) {
      const stand = yield* still(window);
      if (stand.seq <= seq) return stand;
      yield* wheelBy(window, -Math.min(4000, 400 + (stand.seq - seq) * 4));
    }
    return yield* still(window);
  });

// Waits until the conversation that is shown has a row.
export const rowsDrawn = ({ page }: Window) =>
  promise(() =>
    page.waitForFunction(
      () =>
        document.querySelector(
          'section[aria-label^="Session "] [aria-label="Conversation"] [data-seqs]',
        ) !== null,
      null,
      { timeout: 20_000 },
    ),
  );

export const reload = (window: Window) =>
  Effect.gen(function* () {
    yield* promise(() => window.page.reload());
    yield* settled(panels(window), (shown) => shown.length === 2, "20 seconds");
    yield* rowsDrawn(window);
  });

// Adds `count` turns to the conversation, as messages that come while the window is closed or open do.
export const append = (ctx: Effect.Success<typeof setup>, from: number, count: number) =>
  ctx.script("pico/transcript/write", {
    session: s1,
    entries: Array.from({ length: count }, (_, at) =>
      turn(from + at, "Later", false, `${ctx.project}/harbor.png`),
    ).flat(),
  });

// Quits the app and opens it again on the same data, and waits for the conversation to draw rows. `between`
// runs while the app is closed.
export const restart = (
  ctx: Effect.Success<typeof setup>,
  window: Window,
  between: Effect.Effect<void, unknown, never> = Effect.void,
) =>
  Effect.gen(function* () {
    yield* quit(window);
    yield* between;
    const again = yield* ctx.launch();
    yield* settled(panels(again), (shown) => shown.length === 2, "20 seconds");
    yield* rowsDrawn(again);
    return again;
  });

// Makes the window that the app opens next narrower, by changing the bounds it saved when it quit.
export const narrowerNextTime = (userData: string, by: number) =>
  promise(async () => {
    const file = `${userData}/Local State`;
    const state = JSON.parse(await readFile(file, "utf8")) as {
      windowStates: { main: { right: number } };
    };
    state.windowStates.main.right -= by;
    await writeFile(file, JSON.stringify(state));
  });

// How far the end of the last row is below the bottom of the view; 0 when the end is shown.
export const belowView = (window: Window) =>
  promise(() =>
    scrollerOf(window).evaluate((scroller) => {
      const rows = scroller.querySelectorAll("[data-seqs]");
      const last = rows[rows.length - 1]?.getBoundingClientRect().bottom ?? Number.NaN;
      return Math.max(0, last - scroller.getBoundingClientRect().bottom);
    }),
  );

// The first seq of the top-level row before the one that lists `seq`.
export const seqBefore = (window: Window, seq: number) =>
  promise(() =>
    scrollerOf(window).evaluate((scroller, wanted) => {
      const rows = [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")].filter(
        (row) => row.parentElement?.closest("[data-seqs]") == null,
      );
      const at = rows.findIndex((row) => row.dataset["seqs"]?.split(" ").includes(String(wanted)));
      return at <= 0 ? null : Number(rows[at - 1]?.dataset["seqs"]?.split(" ")[0]);
    }, seq),
  );

// The top of the row with the key that lists the seq, from the top of the view; NaN while it is not drawn.
export const topOfSeq = (window: Window, seq: number, key?: string) =>
  promise(() =>
    scrollerOf(window).evaluate(
      (scroller, wanted) => {
        const row = [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")].find(
          (each) =>
            each.parentElement?.closest("[data-seqs]") == null &&
            each.dataset["seqs"]?.split(" ").includes(String(wanted.seq)) === true &&
            (wanted.key === undefined || each.dataset["key"] === wanted.key),
        );
        return row === undefined
          ? Number.NaN
          : row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      },
      { seq, key },
    ),
  );

// Waits until the row stands where it stood, within 2 px, and the view has stopped moving.
export const shownAt = (window: Window, wanted: Stand) =>
  Effect.gen(function* () {
    yield* settled(
      topOfSeq(window, wanted.seq, wanted.key),
      (top) => Math.abs(top - wanted.top) <= 2,
      "20 seconds",
    );
    const quiet = yield* still(window);
    const top = yield* topOfSeq(window, wanted.seq, wanted.key);
    expect(Math.abs(top - wanted.top)).toBeLessThanOrEqual(2);
    return quiet;
  });

export const s2 = "01KDVDNA006WS0A7AS7VS2T4S2";

// A second session with the same turns, opened in the workspace.
export const secondSession = (ctx: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    yield* ctx.script("pico/transcript/create", { id: s2, cwd: ctx.project });
    yield* ctx.script("pico/transcript/write", {
      session: s2,
      entries: entriesOf("Tide", false, `${ctx.project}/harbor.png`),
    });
    yield* ctx.script("pico/workspaces/open", {
      workspace: ctx.workspace,
      session: s2,
    });
  });

// Records the scrollTop of the conversation in each animation frame that shows rows with a size, in every page
// this window loads from now on. A frame is sampled before its layout, so a value is what the frame before
// it painted, and the first frame that shows the rows is left out: what it painted is the next one's value.
export const recordFrames = ({ page }: Window) =>
  promise(() =>
    page.addInitScript(() => {
      const frames: Array<number> = [];
      let before = false;
      Object.assign(globalThis, { pictureFrames: frames });
      const tick = () => {
        const scroller = document.querySelector<HTMLElement>(
          'section[aria-label^="Session "] [aria-label="Conversation"]',
        );
        const shown =
          scroller !== null &&
          scroller.getClientRects().length > 0 &&
          scroller.querySelector("[data-seqs]") !== null;
        if (scroller !== null && shown && before) frames.push(scroller.scrollTop);
        before = shown;
        requestAnimationFrame(tick);
      };
      tick();
    }),
  );

export const framesOf = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => (globalThis as unknown as { pictureFrames: Array<number> }).pictureFrames),
  );

export const spaceTitle = ({ page }: Window, n: number) =>
  page.locator(".pico-space-title", { hasText: new RegExp(`^Space ${n}$`, "u") });

export interface KeyedStand {
  // The key of the first top-level row that reaches below the top of the view, and how far its top is from it.
  readonly key: string;
  readonly top: number;
  readonly scrollTop: number;
}

const keyedStanding = (window: Window) =>
  promise(() =>
    scrollerOf(window).evaluate((scroller): KeyedStand | null => {
      const view = scroller.getBoundingClientRect().top;
      const rows = [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")].filter(
        (row) => row.parentElement?.closest("[data-seqs]") == null,
      );
      const row = rows.find((each) => each.getBoundingClientRect().bottom > view + 1);
      return row === undefined
        ? null
        : {
            key: row.dataset["key"] ?? "",
            top: row.getBoundingClientRect().top - view,
            scrollTop: scroller.scrollTop,
          };
    }),
  );

const stillKeyed = (window: Window) =>
  Effect.gen(function* () {
    let last = "";
    let same = 0;
    for (let tries = 0; tries < 200 && same < 5; tries++) {
      yield* Effect.sleep("100 millis");
      const now = JSON.stringify(yield* keyedStanding(window));
      same = now === last ? same + 1 : 0;
      last = now;
    }
    return (yield* keyedStanding(window)) as KeyedStand;
  });

// The type and key of each top-level row that lists the seq, in order.
export const rowsListing = (window: Window, seq: number) =>
  promise(() =>
    scrollerOf(window).evaluate((scroller, wanted) => {
      return [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")]
        .filter(
          (row) =>
            row.parentElement?.closest("[data-seqs]") == null &&
            row.dataset["seqs"]?.split(" ").includes(String(wanted)),
        )
        .map((row) => ({ type: row.dataset["type"] ?? "", key: row.dataset["key"] ?? "" }));
    }, seq),
  );

// The seq of the reply entry of a turn with a split reply, by its opening words.
export const replySeq = (ctx: Effect.Success<typeof setup>, opening: string) =>
  Effect.gen(function* () {
    const { entries } = (yield* ctx.script("pico/transcript/read", {
      session: s1,
      limit: 2000,
    })) as {
      readonly entries: ReadonlyArray<{ readonly seq: number; readonly data: Schema.Json }>;
    };
    const found = entries.find(({ data }) => JSON.stringify(data).includes(opening));
    return found?.seq ?? (yield* Effect.die(`no entry says ${opening}`));
  });

// Scrolls the view, with the scroller's own scrollBy as a drag of the scrollbar would, until the row with
// the key stands `above` px above the top of the view.
export const putKeyedRowAt = (window: Window, key: string, above: number) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 20; tries++) {
      const gap = yield* promise(() =>
        scrollerOf(window).evaluate(
          (scroller, args) => {
            const row = [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")].find(
              (each) =>
                each.dataset["key"] === args.key &&
                each.parentElement?.closest("[data-seqs]") == null,
            );
            if (row === undefined) return Number.NaN;
            const gap =
              row.getBoundingClientRect().top - scroller.getBoundingClientRect().top + args.above;
            if (Math.abs(gap) > 1) scroller.scrollBy({ top: gap, behavior: "instant" });
            return gap;
          },
          { key, above },
        ),
      );
      if (Number.isNaN(gap)) return yield* Effect.die(`no row has the key ${key}`);
      yield* Effect.sleep("300 millis");
      if (Math.abs(gap) <= 1) return yield* stillKeyed(window);
    }
    return yield* stillKeyed(window);
  });

// Waits until the row with the key stands where it stood, within 2 px, and the view has stopped moving.
export const keyedShownAt = (window: Window, wanted: KeyedStand) =>
  Effect.gen(function* () {
    const topOf = promise(() =>
      scrollerOf(window).evaluate((scroller, key) => {
        const row = [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")].find(
          (each) =>
            each.dataset["key"] === key && each.parentElement?.closest("[data-seqs]") == null,
        );
        return row === undefined
          ? Number.NaN
          : row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
      }, wanted.key),
    );
    yield* settled(topOf, (top) => Math.abs(top - wanted.top) <= 2, "20 seconds");
    const quiet = yield* stillKeyed(window);
    expect(quiet.key).toBe(wanted.key);
    expect(Math.abs(quiet.top - wanted.top)).toBeLessThanOrEqual(2);
    return quiet;
  });

// The top of the text in the conversation, from the top of the view; NaN while it is not drawn. A text that
// is the line of a paragraph the reader stands at.
export const topOfText = (window: Window, text: string) =>
  promise(() =>
    scrollerOf(window).evaluate((scroller, wanted) => {
      const line = [
        ...scroller.querySelectorAll<HTMLElement>('[data-type="pico/conversation-ui/assistant"] p'),
      ].find((each) => each.textContent === wanted);
      return line === undefined
        ? Number.NaN
        : line.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    }, text),
  );

// Scrolls until the paragraph with this text stands `below` px below the top of the view, and waits until the
// view is still.
export const putTextAt = (window: Window, text: string, below: number) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 36; tries++) {
      const top = yield* topOfText(window, text);
      const gap = top - below;
      if (!Number.isNaN(top) && Math.abs(gap) <= 1) break;
      yield* promise(() =>
        scrollerOf(window).evaluate(
          (scroller, by) => scroller.scrollBy({ top: by, behavior: "instant" }),
          Number.isNaN(top) ? (tries % 12 < 6 ? -1500 : 1500) : gap,
        ),
      );
      yield* Effect.sleep("300 millis");
    }
    yield* still(window);
    return yield* topOfText(window, text);
  });

// Waits until the paragraph stands where it stood, within 2 px, and then 2.5 s more, so that what loads
// late has loaded, and it stands there still.
export const textShownAt = (window: Window, text: string, at: number) =>
  Effect.gen(function* () {
    yield* settled(topOfText(window, text), (top) => Math.abs(top - at) <= 2, "20 seconds");
    yield* Effect.sleep("2500 millis");
    yield* still(window);
    expect(Math.abs((yield* topOfText(window, text)) - at)).toBeLessThanOrEqual(2);
  });
