import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { s1, s1EntriesShown } from "@usepico/conversation-ui/testing";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import type { Locator } from "playwright";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { firstBatch, rowWithSeq, secondBatch } from "../test/conversation-rows.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { conversationPlugins } from "../test/plugin-lists.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

interface Request {
  readonly id: string;
  readonly payload: { readonly input: unknown };
}

interface Entry {
  readonly seq: number;
  readonly kind: string;
  readonly data: unknown;
}

interface Chunk {
  readonly requestId: string;
  readonly values: ReadonlyArray<
    { readonly _tag: "Ready" } | { readonly _tag: "Item"; readonly value: ReadonlyArray<Entry> }
  >;
}

// Loads the page again and collects the frames that cross its connection to pico/server since.
const framesOf = ({ page }: Window) =>
  promise(async () => {
    const sent: Array<string> = [];
    const received: Array<string> = [];
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => sent.push(String(payload)));
      socket.on("framereceived", ({ payload }) => received.push(String(payload)));
    });
    await page.reload();
    return { sent, received };
  });

const linesWith = (frames: ReadonlyArray<string>, text: string) =>
  frames.flatMap((frame) => frame.split("\n")).filter((line) => line.includes(text));

const requestsOf = (sent: ReadonlyArray<string>, action: string) =>
  linesWith(sent, `"${action}"`).map((line) => JSON.parse(line) as Request);

const detailsAsked = (sent: ReadonlyArray<string>) =>
  requestsOf(sent, "pico/conversation-ui/details").map(({ payload }) => payload.input);

// The entries the outlines the window subscribed to brought, in the order they came.
const outlineOf = ({
  sent,
  received,
}: {
  readonly sent: ReadonlyArray<string>;
  readonly received: ReadonlyArray<string>;
}) => {
  const asked = requestsOf(sent, "pico/conversation-ui/outline").map(({ id }) => id);
  return linesWith(received, '"Chunk"')
    .map((line) => JSON.parse(line) as Chunk)
    .filter(({ requestId }) => asked.includes(requestId))
    .flatMap(({ values }) => values)
    .flatMap((each) => (each._tag === "Item" ? each.value : []));
};

const click = (batch: Locator, name: string | RegExp) =>
  promise(() => batch.getByRole("button", { name }).click());

const contains = (batch: Locator, label: string, text: string) =>
  promise(() => batch.getByLabel(label).filter({ hasText: text }).waitFor({ timeout: 10_000 }));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the content of a conversation's work in the desktop window", (it) => {
  it.effect(
    "does not cross the connection when the conversation opens, crosses once for a batch when that batch opens, and for a batch opened while pico is down once pico is back, where the batch says until then that it waits for pico",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", conversationPlugins);
        const daemon = yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/transcript/create", { id: s1, cwd: project });
        yield* script("pico/transcript/write", { session: s1, entries: s1EntriesShown });
        yield* script("pico/workspaces/open", { workspace, session: s1 });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        const crossed = yield* framesOf(window);
        yield* openFromTree(window, s1);
        const conversation = window.page.locator('[aria-label="Conversation"]');
        yield* promise(() => conversation.getByText("done two").waitFor({ timeout: 5_000 }));
        const received = crossed.received.join("");
        expect(received).not.toMatch(/(?:THINK|INPUT|NATIVE|OUT|OUTPUT)-\d/u);
        const outline = outlineOf(crossed);
        expect(outline.map(({ seq }) => seq)).toStrictEqual(s1EntriesShown.map((_, n) => n + 1));
        expect(outline[1]?.data).toStrictEqual({ from: "pico/server", text: "fix login" });
        expect(outline[7]?.data).toStrictEqual({
          _tag: "Reply",
          content: [{ type: "text", text: "done one" }],
        });
        expect(
          outline.filter(({ kind }) => kind === "tool-result").map(({ data }) => data),
        ).toStrictEqual([
          { call: "c1", failed: false },
          { call: "c2", failed: true },
          { call: "c3", failed: false },
        ]);
        expect(detailsAsked(crossed.sent)).toStrictEqual([]);

        const [first, second] = [firstBatch(conversation), secondBatch(conversation)];
        yield* click(first, /^Worked for/u);
        yield* click(first, "bash");
        yield* contains(first, "Input", "INPUT-4");
        yield* contains(first, "Result", "OUT-5");
        yield* click(first, "read");
        yield* contains(first, "Result", "Failed: OUT-7");
        yield* click(first, /^Worked for/u);
        yield* click(first, /^Worked for/u);
        yield* click(first, "bash");
        yield* contains(first, "Result", "OUT-5");
        expect(detailsAsked(crossed.sent)).toStrictEqual([{ session: s1, seqs: [4, 5, 6, 7] }]);

        yield* daemon.stop;
        const status = window.page.locator("#root");
        yield* promise(() => status.filter({ hasText: "Disconnected" }).waitFor());
        yield* click(second, /^Worked for/u);
        yield* click(second, "bash");
        yield* contains(second, "Result", "Not loaded");
        const waiting = conversation.getByText("Available when connected to pico");
        expect(yield* promise(() => waiting.count())).toBe(1);
        yield* contains(first, "Result", "OUT-5");
        expect(yield* promise(() => conversation.getByText("done one").count())).toBe(1);

        yield* startDaemon(home);
        yield* contains(second, "Result", "OUT-15");
        expect(yield* promise(() => waiting.count())).toBe(0);
        yield* contains(first, "Result", "OUT-5");
        expect(detailsAsked(crossed.sent)).toHaveLength(2);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "sends a long notice as its first line only, fetches the rest once when it opens, and keeps it when pico stops, where a notice never opened says it waits for pico",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", conversationPlugins);
        const daemon = yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        const title = '"Run the slow test suite" failed (pico/shell, job 7)';
        const report = (name: string) =>
          `${title}\n${Array.from({ length: 1_500 }, (_, n) => `${name} line ${n} of the report`).join("\n")}`;
        const notice = (n: number, from: string, text: string) => ({
          kind: "input",
          key: `01KDVDNAZ9GMVY4WD7SY5WN00${n}`,
          data: { from, text, notice: true },
        });
        const typed = {
          kind: "input",
          key: "01KDVDNAZ9GMVY4WD7SY5WN000",
          data: { from: "pico/server", text: report("TYPED") },
        };
        yield* script("pico/transcript/create", { id: s1, cwd: project });
        yield* script("pico/transcript/write", {
          session: s1,
          entries: [
            typed,
            notice(1, "pico/jobs", report("FIRST")),
            notice(2, "pico/jobs", report("SECOND")),
            notice(3, "acme/watch", "build 7 is green"),
          ],
        });
        yield* script("pico/workspaces/open", { workspace, session: s1 });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        const crossed = yield* framesOf(window);
        yield* openFromTree(window, s1);
        const conversation = window.page.locator('[aria-label="Conversation"]');
        yield* promise(() =>
          conversation.getByText("build 7 is green").waitFor({ timeout: 10_000 }),
        );
        const outline = outlineOf(crossed);
        expect(outline.map(({ data }) => data)).toStrictEqual([
          { from: "pico/server", text: report("TYPED") },
          { from: "pico/jobs", notice: true, firstLine: title },
          { from: "pico/jobs", notice: true, firstLine: title },
          { from: "acme/watch", text: "build 7 is green", notice: true },
        ]);
        expect(crossed.received.join("")).not.toMatch(/(?:FIRST|SECOND) line/u);
        const [first, second, plain] = [
          rowWithSeq(conversation, 2),
          rowWithSeq(conversation, 3),
          rowWithSeq(conversation, 4),
        ];
        expect(yield* promise(() => plain.getByText("build 7 is green").count())).toBe(1);
        expect(yield* promise(() => plain.getByRole("button").count())).toBe(0);
        expect(detailsAsked(crossed.sent)).toStrictEqual([]);

        yield* click(first, title);
        yield* promise(() => first.locator("pre").waitFor({ timeout: 10_000 }));
        expect(yield* promise(() => first.textContent())).toContain("from pico/jobs");
        expect(yield* promise(() => first.locator("pre").textContent())).toBe(
          report("FIRST").slice(title.length + 1),
        );
        yield* click(first, title);
        yield* click(first, title);
        yield* promise(() => first.locator("pre").waitFor({ timeout: 10_000 }));
        expect(detailsAsked(crossed.sent)).toStrictEqual([{ session: s1, seqs: [2] }]);

        yield* daemon.stop;
        const status = window.page.locator("#root");
        yield* promise(() => status.filter({ hasText: "Disconnected" }).waitFor());
        yield* click(second, title);
        yield* promise(() => second.getByText("Not loaded").waitFor({ timeout: 10_000 }));
        yield* promise(() =>
          second.getByText("Available when connected to pico").waitFor({ timeout: 10_000 }),
        );
        expect(yield* promise(() => first.locator("pre").count())).toBe(1);

        yield* startDaemon(home);
        yield* promise(() => second.locator("pre").waitFor({ timeout: 10_000 }));
        expect(yield* promise(() => second.locator("pre").textContent())).toBe(
          report("SECOND").slice(title.length + 1),
        );
        expect(detailsAsked(crossed.sent)).toStrictEqual([
          { session: s1, seqs: [2] },
          { session: s1, seqs: [3] },
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
