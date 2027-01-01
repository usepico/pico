// A window on a home whose model is the fake of test/pico.ts, with a session the test sends messages to
// by pico/loop/send and reads back by pico/transcript/read, as a script outside the window would.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { written } from "./user-plugins.ts";
import { BuiltApp, envWith, openApp, type Window } from "./electron.ts";
import { openFromTree, panels, promise, settled } from "./layout-window.ts";
import { EndedCommands, endingCommands } from "./jobs.ts";
import { newSessionId } from "./palette-home.ts";
import {
  FirstParty,
  picoHomeWith,
  type Shared,
  scriptOn,
  sharedHome,
  startDaemon,
} from "./pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };

interface Entry {
  readonly seq: number;
  readonly kind: string;
  readonly key: string | null;
  readonly data: Record<string, unknown>;
}

// A home with a daemon and a script connected to it. beforeStart runs with the home before its daemon starts, as a
// test writes a user plugin there. stopDaemon stops the daemon, as a lost pico, which removes the file that tells
// where to connect; startAgain starts it again on the same home and connects the script to it.
export const rewindHome = (
  beforeStart: (home: {
    readonly home: string;
    readonly dir: string;
  }) => Effect.Effect<void> = () => Effect.void,
  extraToml = "",
) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    yield* beforeStart(home);
    let daemon = yield* startDaemon(home);
    yield* endingCommands(home);
    const connect = Effect.gen(function* () {
      const scope = yield* Scope.make();
      return { scope, call: yield* Effect.provideService(scriptOn(home.home), Scope.Scope, scope) };
    });
    let connection = yield* connect;
    yield* Effect.addFinalizer(() => Scope.close(connection.scope, Exit.void));
    const script: typeof connection.call = (action, input) =>
      Effect.suspend(() => connection.call(action, input));
    const stopDaemon = Effect.andThen(
      Effect.suspend(() => Scope.close(connection.scope, Exit.void)),
      Effect.suspend(() => daemon.stop),
    );
    const startAgain = Effect.gen(function* () {
      daemon = yield* startDaemon(home);
      connection = yield* connect;
    });
    return { home, script, stopDaemon, startAgain };
  });

// The home that the tests of a file share when none needs a plugin or a restart of its own.
export class RewindHarbor extends Context.Service<
  RewindHarbor,
  Shared<Effect.Success<ReturnType<typeof rewindHome>>>
>()("test/RewindHarbor") {
  // With what every test of the file needs: the app, the release and the end of the commands a test started.
  static readonly layer = Layer.mergeAll(
    BuiltApp.layer,
    FirstParty.layer,
    EndedCommands,
    sharedHome(RewindHarbor, rewindHome()).pipe(Layer.provide(FirstParty.layer)),
  );

  // A session of the test, in a workspace and a folder of its own, and a window on the shared home.
  static readonly start = () =>
    Effect.flatMap(
      Effect.flatMap(RewindHarbor, ({ home }) => home),
      (shared) => startRewindSession(shared),
    );
}

// As RewindHarbor.start, on any rewindHome. A request to the fake model is the session's when its system prompt names
// the folder, which lastRequest reads.
const startRewindSession = (shared: Effect.Success<ReturnType<typeof rewindHome>>) =>
  Effect.gen(function* () {
    const { home, script, stopDaemon, startAgain } = shared;
    const session = newSessionId();
    const project = `${home.dir}/harbor-${session}`;
    yield* makeDirectory(project);
    const { id } = (yield* script("pico/workspaces/create", {
      name: `harbor ${session}`,
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: session, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session });
    let sent = 0;
    const entries = Effect.map(
      script("pico/transcript/read", { session, limit: 1000 }),
      (out) => (out as unknown as { readonly entries: ReadonlyArray<Entry> }).entries,
    );
    const runEnds = Effect.map(entries, (all) => all.filter(({ kind }) => kind === "run-end"));
    const runStarts = Effect.map(entries, (all) => all.filter(({ kind }) => kind === "run-start"));
    // Sends a message by pico/loop/send and answers its seq.
    const send = (text: string) =>
      Effect.map(
        script("pico/loop/send", {
          session,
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
    return {
      home,
      script,
      session,
      project,
      window,
      entries,
      runEnds,
      runStarts,
      send,
      turn,
      stopDaemon,
      startAgain,
    };
  });

export const startRewindHome = (
  beforeStart?: Parameters<typeof rewindHome>[0],
  extraToml?: string,
) => Effect.flatMap(rewindHome(beforeStart, extraToml), (own) => startRewindSession(own));

export const openSession = (window: Window, session: string) => openFromTree(window, session);

export const conversationOf = ({ page }: Window) => page.locator('[aria-label="Conversation"]');

const rowsIn = (conversation: Locator) => conversation.getByTestId("conversation-ui/row");

export const userRow = (conversation: Locator, text: string) =>
  rowsIn(conversation)
    .and(conversation.page().locator('[data-type="pico/conversation-ui/user"]'))
    .filter({ hasText: text });

// The space between the bottom of a message's bubble and the top of the row after it.
export const gapUnder = (message: Locator, next: Locator) =>
  promise(async () => {
    const bubble = await message.locator("p").boundingBox();
    const below = await next.boundingBox();
    return (below?.y ?? 0) - ((bubble?.y ?? 0) + (bubble?.height ?? 0));
  });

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

// The last request to the fake model that came from a session that works in the folder, as the role and text of
// each message.
export const lastRequest = (
  requests: ReadonlyArray<{ readonly body?: unknown }>,
  project: string,
) => {
  const mine = requests.findLast(({ body }) =>
    JSON.stringify(body).includes(`Working directory: ${project}\\n`),
  );
  const { messages } = (mine as { readonly body: unknown }).body as {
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

// A tap of a finger at the middle of the element: a touch start and end through the browser's input, not a click.
// It waits until the element is what a finger at its middle would hit, since the layout keeps moving for a
// while after a resize and its box can lie outside the window until then.
export const tap = ({ page }: Window, element: Locator) =>
  promise(async () => {
    let box = await element.boundingBox();
    const hit = (at: { x: number; y: number }) =>
      element.evaluate((e, { x, y }) => e.contains(document.elementFromPoint(x, y)), at);
    for (let reads = 0; reads < 100; reads++) {
      if (box !== null && (await hit({ x: box.x + box.width / 2, y: box.y + box.height / 2 })))
        break;
      await Bun.sleep(100);
      box = await element.boundingBox();
    }
    if (box === null) throw new Error("nothing to tap");
    const session = await page.context().newCDPSession(page);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    await session.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
    await session.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  });

// Whether the image has loaded: it has a size of its own, which a blank thumbnail lacks.
export const hasLoaded = (image: Locator) =>
  promise(() => image.evaluate((each) => (each as HTMLImageElement).naturalWidth > 0));

// A user plugin that holds each pico/loop/send of the text until the release file exists, and writes the entered
// file when it holds one.
export const holdingSend = (text: string) => ({
  beforeStart: (home: { readonly home: string; readonly dir: string }) =>
    written(home.home, "gate", {
      "package.json": JSON.stringify({
        name: "@acme/gate",
        type: "module",
        exports: { ".": "./src/index.ts" },
      }),
      "src/index.ts": `import { existsSync, writeFileSync } from "node:fs";
import * as Effect from "effect/Effect";
import { Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("acme/gate", {}), {
  requires: [KernelApi],
  setup: () => Effect.as(Hooks.on(KernelApi.hooks["action-call"], (value) => {
    const input = value.decision._tag === "Continue" ? value.decision.input : null;
    const held = value.call.action === "pico/loop/send" && typeof input === "object" && input !== null && "text" in input && input.text === ${JSON.stringify(text)};
    if (!held) return Effect.succeed(value);
    return Effect.gen(function* () {
      yield* Effect.sync(() => writeFileSync(${JSON.stringify(`${home.dir}/entered`)}, ""));
      while (!existsSync(${JSON.stringify(`${home.dir}/release`)})) yield* Effect.sleep("20 millis");
      return value;
    });
  }, { stage: "extend" }), {}),
});`,
    }),
  toml: '[plugins."@acme/gate"]\nenabled = true\n',
});
