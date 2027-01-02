// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off
// A conversation of 120 turns in the desktop window, and what a test asks of where its reader stands.
import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import type { Page } from "playwright";
import { drawn, plain } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import type { TranscriptApi } from "@usepico/transcript/api";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, quit, type Window } from "./electron.ts";
import { openFromTree, panels, promise, settled } from "./layout-window.ts";
import { picoHomeWith, scriptOn, startDaemon } from "./pico.ts";

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

export const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
export const turns = 120;
const base32 = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

export const inputId = (n: number) =>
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

// Turn n is a question and an answer with a paragraph and a code block; every eighth has a step between
// them, and turn 5 has a picture that loads late.
export const turn = (n: number, web: string, word: string): ReadonlyArray<NewEntry> => [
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
  reply(
    `Answer ${n}\n\nThe harbor master logged ship ${n} at the north pier, and the tide tables say it leaves at dusk with a full load.${
      n === 5 ? `\n\n![late](${web}/late.png)` : ""
    }\n\n\`\`\`ts\nconst ship${n} = { pier: "north", load: ${n} };\nconsole.log(ship${n});\n\`\`\``,
  ),
  { kind: "run-end", data: { _tag: "Done" } },
];

export const entriesOf = (web: string, word = "Question"): ReadonlyArray<NewEntry> =>
  Array.from({ length: turns }, (_, n) => turn(n, web, word)).flat();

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

// A window on a home with the conversation, and a way to open the app again on the same data.
export const setup = Effect.gen(function* () {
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
  yield* script("pico/transcript/create", { id: s1, cwd: project });
  yield* script("pico/transcript/write", {
    session: s1,
    entries: entriesOf(web),
  });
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
  yield* promise(() => scrollerOf(window).getByText(lastRow).waitFor({ timeout: 20_000 }));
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

export interface Stand {
  // The seq of the first row that reaches below the top of the view, and how far its top is from that top.
  readonly seq: number;
  readonly top: number;
  readonly scrollTop: number;
}

// Where the reader is: the row at the top of the view and the distance of its top from the view's top. It
// reads rows that a browser skips for being far from the view at the size it gives them now.
export const standing = (window: Window) =>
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

export const reload = (window: Window) =>
  Effect.gen(function* () {
    yield* promise(() => window.page.reload());
    yield* settled(panels(window), (shown) => shown.length === 2, "20 seconds");
    yield* promise(() =>
      scrollerOf(window).locator("[data-seqs]").first().waitFor({ timeout: 20_000 }),
    );
  });

// Adds `count` turns to the conversation, as messages that come while the window is closed or open do.
export const append = (ctx: Effect.Success<typeof setup>, from: number, count: number) =>
  ctx.script("pico/transcript/write", {
    session: s1,
    entries: Array.from({ length: count }, (_, at) => turn(from + at, ctx.web, "Later")).flat(),
  });

// Quits the app and opens it again on the same data, and waits for the conversation to draw rows.
export const restart = (ctx: Effect.Success<typeof setup>, window: Window) =>
  Effect.gen(function* () {
    yield* quit(window);
    const again = yield* ctx.launch();
    yield* settled(panels(again), (shown) => shown.length === 2, "20 seconds");
    yield* promise(() =>
      scrollerOf(again).locator("[data-seqs]").first().waitFor({ timeout: 20_000 }),
    );
    return again;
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

export const near = (a: Stand | null, b: Stand | null, within = 2) =>
  a !== null && b !== null && a.seq === b.seq && Math.abs(a.top - b.top) <= within;

// The top of the row that lists the seq, from the top of the view; NaN while it is not drawn.
export const topOfSeq = (window: Window, seq: number) =>
  promise(() =>
    scrollerOf(window).evaluate((scroller, wanted) => {
      const row = [...scroller.querySelectorAll<HTMLElement>("[data-seqs]")].find(
        (each) =>
          each.parentElement?.closest("[data-seqs]") == null &&
          each.dataset["seqs"]?.split(" ").includes(String(wanted)),
      );
      return row === undefined
        ? Number.NaN
        : row.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
    }, seq),
  );

// Waits until the row stands where it stood, within 2 px, and the view has stopped moving.
export const shownAt = (window: Window, wanted: Stand) =>
  Effect.gen(function* () {
    yield* settled(
      topOfSeq(window, wanted.seq),
      (top) => Math.abs(top - wanted.top) <= 2,
      "20 seconds",
    );
    const quiet = yield* still(window);
    const top = yield* topOfSeq(window, wanted.seq);
    expect(Math.abs(top - wanted.top)).toBeLessThanOrEqual(2);
    return quiet;
  });

export type { Page };

export const s2 = "01KDVDNA006WS0A7AS7VS2T4S2";

// A second session with the same turns, opened in the workspace.
export const secondSession = (ctx: Effect.Success<typeof setup>) =>
  Effect.gen(function* () {
    yield* ctx.script("pico/transcript/create", { id: s2, cwd: ctx.project });
    yield* ctx.script("pico/transcript/write", {
      session: s2,
      entries: entriesOf(ctx.web, "Tide"),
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
