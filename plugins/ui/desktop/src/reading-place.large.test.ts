import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Page } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import type { TranscriptApi } from "@usepico/transcript/api";
import { BuiltApp, envWith, openApp, shownOnLinux } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };
const replies = 40;
const paragraph = "The quick brown fox reads a file and prints forty two lines of it, then stops. ";

const entries: ReadonlyArray<NewEntry> = [
  { kind: "input", key: "01KDVDNAZ9GMVY4WD7SY5WW002", data: { from: "pico/server", text: "go" } },
  { kind: "run-start", data: {} },
  ...Array.from({ length: replies }, (_, n): NewEntry => ({
    kind: "model-result",
    data: {
      _tag: "Reply",
      model,
      content: [
        { type: "text", text: `Reply ${n}\n\n${`${paragraph}\n\n`.repeat(3)}` },
      ] as ReadonlyArray<Schema.Json>,
      stop: "end",
      usage,
      seen: 1,
    },
  })),
  { kind: "run-end", data: { _tag: "Done" } },
];

// iosLike makes this window answer as the web view of iOS 18 does: it does not anchor the scroll, and says so.
const opened = (iosLike: boolean) =>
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
    yield* script("pico/transcript/write", { session: s1, entries });
    yield* script("pico/workspaces/open", { workspace, session: s1 });
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* shownOnLinux(window);
    yield* settled(panels(window), (shown) => shown.length === 1, "20 seconds");
    if (iosLike)
      yield* promise(async () => {
        await window.page.addStyleTag({
          content: '[aria-label="Conversation"] { overflow-anchor: none; }',
        });
        await window.page.evaluate(() => {
          const supports = CSS.supports.bind(CSS);
          CSS.supports = (...args: Array<string>) =>
            args[0] === "overflow-anchor"
              ? false
              : (supports as (...a: Array<string>) => boolean)(...args);
        });
      });
    yield* openFromTree(window, s1);
    yield* promise(() =>
      window.page
        .locator('[aria-label="Conversation"]')
        .getByText(`Reply ${replies - 1}`)
        .waitFor(),
    );
    return window.page;
  });

const reader = "Reply 20";

// Where the first line of the reply being read stands under the top of the view, once the layout is quiet.
const standing = (page: Page) =>
  Effect.andThen(
    Effect.sleep("300 millis"),
    promise(() =>
      page.evaluate((text) => {
        const scroller = document.querySelector('[aria-label="Conversation"]') as HTMLElement;
        const line = [...scroller.querySelectorAll("p")].find((each) => each.textContent === text);
        return (line?.getBoundingClientRect().top ?? NaN) - scroller.getBoundingClientRect().top;
      }, reader),
    ),
  );

// Scrolls so that the reader stands 300 px under the top of the view. Rows that were not drawn take their real
// height once the jump has brought them near the view, so it scrolls again until the reader stands there.
const place = (page: Page): Effect.Effect<number> =>
  Effect.gen(function* () {
    for (let tries = 0; ; tries += 1) {
      yield* promise(() =>
        page.evaluate((text) => {
          const scroller = document.querySelector('[aria-label="Conversation"]') as HTMLElement;
          const line = [...scroller.querySelectorAll("p")].find(
            (each) => each.textContent === text,
          );
          if (line === undefined) throw new Error("the reader is not drawn");
          scroller.scrollTop +=
            line.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 300;
        }, reader),
      );
      const stood = yield* standing(page);
      if (Math.abs(stood - 300) < 1 || tries === 5) return stood;
    }
  });

// Changes the height of the row that is `rows` rows after the one of the reader, like a picture that finishes loading.
const pad = (page: Page, rows: number, px: number) =>
  promise(() =>
    page.evaluate(
      ([text, rows, px]) => {
        const line = [...document.querySelectorAll("p")].find((each) => each.textContent === text);
        let row: Element | null = line?.closest("li") ?? null;
        for (let n = 0; n < Math.abs(rows); n += 1)
          row =
            rows > 0 ? (row?.nextElementSibling ?? null) : (row?.previousElementSibling ?? null);
        (row as HTMLElement).style.paddingBottom = `${px}px`;
      },
      [reader, rows, px] as const,
    ),
  );

const changes = (page: Page) =>
  Effect.gen(function* () {
    const stood = yield* place(page);
    expect(Math.abs(stood - 300)).toBeLessThan(1);
    yield* pad(page, 3, 400);
    expect(Math.abs((yield* standing(page)) - stood)).toBeLessThan(1);
    yield* pad(page, 3, 0);
    expect(Math.abs((yield* standing(page)) - stood)).toBeLessThan(1);
    yield* pad(page, -3, 400);
    expect(Math.abs((yield* standing(page)) - stood)).toBeLessThan(1);
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the text being read in the desktop window", (it) => {
  it.effect(
    "stays where it stands when a row below it grows or shrinks or a row above it grows, as in a web view that does not anchor the scroll",
    () => Effect.flatMap(opened(true), changes).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "stays where it stands when a row below it grows or shrinks or a row above it grows, where the browser anchors the scroll itself",
    () => Effect.flatMap(opened(false), changes).pipe(Effect.scoped),
    240_000,
  );
});
