import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";
import { s1, s1EntriesShown } from "@usepico/conversation-ui/testing";
import { drawn, plain, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { offlinePlugins } from "../test/plugin-lists.ts";
import { spaceTitled } from "../test/space-title.ts";
import { firstBatch, rowsIn, rowsOfType, secondBatch } from "../test/conversation-rows.ts";
import { BuiltApp, envWith, openApp, quit, type Window } from "../test/electron.ts";
import {
  layoutOf,
  moveToNewSpace,
  openFromMenu,
  panels,
  promise,
  sessionRow,
  settled,
  statusOf,
} from "../test/layout-window.ts";
import {
  FirstParty,
  picoHomeWith,
  reading,
  saying,
  scriptOn,
  startDaemon,
  toolDone,
  updateUi,
} from "../test/pico.ts";

const s2 = "01KDVDNA006WS0A7AS7VS1T4T2";
const steps = "pico/conversation-ui/steps";
const fable = { provider: "anthropic", model: "claude-fable-5" };

interface Entry {
  readonly seq: number;
  readonly session: string;
}

const conversationOf = ({ page }: Window, session: string) =>
  page.locator(`section[aria-label="Session ${session}"]`);

const shows = (where: Locator, text: string) =>
  promise(() => where.getByText(text).waitFor({ timeout: 15_000 }));

// The text in a row of the conversation, which the hidden copy of the rail does not repeat as a row.
const shownInRows = (conversation: Locator, text: string) => shows(rowsIn(conversation), text);

const click = (where: Locator, name: string | RegExp) =>
  promise(() => where.getByRole("button", { name }).click());

const batchesOf = (conversation: Locator) => rowsOfType(conversation, steps);

// The line of acme/model-ui, which sits outside the rows.
const modelShows = (where: Locator, text: string) =>
  promise(() => where.getByText(text).waitFor({ timeout: 15_000 }));

// How many of the pictures the page draws are shown, waiting until there are at least n.
const picturesShown = (pictures: Locator, n: number, timeout = 30_000) =>
  promise(() =>
    expect
      .poll(() => pictures.filter({ visible: true }).count(), { timeout })
      .toBeGreaterThanOrEqual(n),
  );

// The outlines the window asks for from now on, and the entries of a session that cross.
const outlinesOf = ({ page }: Window) =>
  Effect.sync(() => {
    const asked: Array<{ readonly id: string; readonly input: unknown }> = [];
    const entries: Array<Entry> = [];
    page.on("websocket", (socket) => {
      socket.on("framesent", ({ payload }) => {
        for (const line of String(payload).split("\n"))
          if (line.includes('"pico/conversation-ui/outline"')) {
            const { id, payload: sent } = JSON.parse(line) as {
              readonly id: string;
              readonly payload: { readonly input: unknown };
            };
            asked.push({ id, input: sent.input });
          }
      });
      socket.on("framereceived", ({ payload }) => {
        for (const line of String(payload).split("\n")) {
          if (!line.includes('"Chunk"')) continue;
          const { requestId, values } = JSON.parse(line) as {
            readonly requestId: string;
            readonly values: ReadonlyArray<{ readonly value?: ReadonlyArray<Entry> }>;
          };
          if (asked.some(({ id }) => id === requestId))
            entries.push(...values.flatMap(({ value }) => value ?? []));
        }
      });
    });
    return {
      inputs: (session: string) =>
        asked.map(({ input }) => input).filter((input) => JSON.stringify(input).includes(session)),
      entriesOf: (session: string) => entries.filter((each) => each.session === session),
    };
  });

const launch = (home: string, userData: string) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the desktop window started while pico is stopped", (it) => {
  it.effect(
    "shows the session list and every conversation it has shown, also 30 days later and after an update of pico/conversation-ui, with the content it had fetched and a word on what it had not, follows the model of a session through acme/model-ui, and once pico is back fetches only the entries it misses, the open batch and the pictures",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(
          '[plugins."@acme/model-ui"]\nenabled = true\n',
          offlinePlugins,
        );
        const daemon = yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const [read, said] = [`${project}/read.png`, `${project}/said.png`];
        for (const [path, drawing] of [
          [read, quarters(40, 40)],
          [said, plain(30, 30)],
        ] as const) {
          const png = yield* drawn(drawing);
          yield* promise(() => Bun.write(path, png));
        }
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/transcript/create", { id: s1, cwd: project });
        yield* script("pico/transcript/write", { session: s1, entries: s1EntriesShown });
        yield* script("pico/loop/create", { id: s2, cwd: project, model: fable });
        const attached = (yield* script("pico/images/add", {
          session: s2,
          data: Buffer.from(yield* drawn(plain(20, 20))).toString("base64"),
        })) as { readonly [field: string]: Schema.Json };
        const messages = [
          { text: reading(read) },
          { text: saying(`Here: ![said](${said})`) },
          { text: "why is it crooked?", images: [Struct.omit(attached, ["source"])] },
        ];
        for (const [at, message] of messages.entries()) {
          const id = `01KDVDNAZ9GMVY4WD7SY5WV00${at}`;
          yield* script("pico/loop/send", { session: s2, id, ...message });
          yield* settled(
            script("pico/transcript/read", { session: s2, limit: 1000 }),
            (entries) => JSON.stringify(entries).split('"kind":"run-end"').length - 1 === at + 1,
          );
        }
        for (const session of [s1, s2])
          yield* script("pico/workspaces/open", { workspace, session });
        const switchTo = (model: string) =>
          script("pico/loop/set-model", { session: s1, model: { provider: "anthropic", model } });

        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        yield* settled(panels(first), (shown) => shown.length === 1);
        yield* openFromMenu(first, "Sessions");
        yield* promise(() => sessionRow(first, s2).click());
        const pictures = (window: Window) => conversationOf(window, s2).locator("img");
        yield* click(batchesOf(conversationOf(first, s2)), /^Worked for/u);
        yield* click(batchesOf(conversationOf(first, s2)), "read");
        yield* picturesShown(pictures(first), 3);
        // A click in the tree of this Space would put s1 in the place of s2.
        yield* moveToNewSpace(first, "Sessions");
        yield* promise(() => sessionRow(first, s1).click());
        const one = conversationOf(first, s1);
        yield* shownInRows(one, "done two");
        const opened = firstBatch(one);
        yield* click(opened, /^Worked for/u);
        yield* click(opened, "bash");
        yield* shows(opened, "OUT-5");
        yield* modelShows(one, "Model: claude-fable-5");
        yield* switchTo("claude-opus-5-5");
        yield* modelShows(one, "Model: claude-opus-5-5");
        // The window saves the session list one second after it came.
        yield* Effect.sleep("1500 millis");
        yield* quit(first);
        yield* daemon.stop;

        const checkOffline = Effect.fn(function* (window: Window) {
          const again = conversationOf(window, s1);
          yield* settled(statusOf(window), (status) => status === "Disconnected");
          for (const session of [s1, s2])
            yield* promise(() => sessionRow(window, session).waitFor({ timeout: 15_000 }));
          expect(yield* promise(() => sessionRow(window, s2).innerText())).toBe(reading(read));
          expect(
            (yield* layoutOf(window)).flatMap(({ panels }) => panels.flatMap(({ tabs }) => tabs)),
          ).toContain("fix login *");
          yield* shownInRows(again, "done one");
          yield* shownInRows(again, "done two");
          yield* modelShows(again, "Model: claude-opus-5-5");
          const [full, slim] = [firstBatch(again), secondBatch(again)];
          yield* click(full, /^Worked for/u);
          yield* click(full, "bash");
          yield* shows(full, "OUT-5");
          expect(yield* promise(() => full.getByText("Available when connected").count())).toBe(0);
          yield* click(slim, /^Worked for/u);
          yield* shows(slim, "Available when connected to pico");
          yield* click(slim, "bash");
          yield* shows(slim.getByLabel("Result"), "Not loaded");
        });
        const offline = yield* launch(home.home, userData);
        yield* checkOffline(offline);
        yield* quit(offline);

        const next = yield* updateUi(home, "conversation-ui");
        const runsUpdate = ({ page }: Window) =>
          promise(() => page.evaluate(() => "updated" in globalThis));
        const updated = yield* startDaemon(next);
        const online = yield* launch(home.home, userData);
        yield* settled(runsUpdate(online), Boolean);
        yield* shownInRows(conversationOf(online, s1), "done two");
        yield* Effect.sleep("1500 millis");
        yield* quit(online);
        yield* updated.stop;

        const last = yield* launch(home.home, userData);
        const later = (yield* Clock.currentTimeMillis) + Duration.toMillis("30 days");
        yield* promise(() => last.page.clock.install({ time: later }));
        yield* promise(() => last.page.reload());
        yield* checkOffline(last);
        expect(yield* runsUpdate(last)).toBe(true);
        const again = conversationOf(last, s1);
        yield* promise(() => spaceTitled(last.page, "Space 1").click());
        const two = conversationOf(last, s2);
        yield* shownInRows(two, toolDone);
        yield* shows(rowsOfType(two, "pico/conversation-ui/assistant"), "Here:");
        yield* shows(two.getByTestId("conversation-ui/user-bubble"), "why is it crooked?");
        yield* click(batchesOf(two), /^Worked for/u);
        yield* click(batchesOf(two), "read");
        const waiting = two.getByText("Image available when connected to pico");
        yield* promise(() =>
          expect
            .poll(() => waiting.filter({ visible: true }).count(), { timeout: 30_000 })
            .toBeGreaterThanOrEqual(3),
        );

        const outlines = yield* outlinesOf(last);
        yield* startDaemon(next);
        const back = yield* scriptOn(home.home);
        const written = (yield* back("pico/transcript/write", {
          session: s1,
          entries: [{ kind: "acme/note", data: "new one" }],
        })) as { readonly seqs: ReadonlyArray<number> };
        yield* back("pico/loop/set-model", {
          session: s1,
          model: { provider: "anthropic", model: "claude-sonnet-5" },
        });
        yield* picturesShown(pictures(last), 3, 15_000);
        expect(yield* promise(() => waiting.count())).toBe(0);
        yield* promise(() => spaceTitled(last.page, "Space 2").click());
        yield* modelShows(again, "Model: claude-sonnet-5");
        yield* shownInRows(again, "new one");
        yield* shows(secondBatch(again), "OUT-15");
        const { entries } = (yield* back("pico/transcript/read", {
          session: s1,
          limit: 1000,
        })) as unknown as { readonly entries: ReadonlyArray<Entry> };
        const [held, note, switched] = entries.slice(-3).map(({ seq }) => seq);
        expect(note).toBe(written.seqs[0]);
        expect(outlines.inputs(s1)).toStrictEqual([{ session: s1, after: held }]);
        expect(outlines.entriesOf(s1).map(({ seq }) => seq)).toStrictEqual([note, switched]);
        expect(outlines.entriesOf(s2)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
