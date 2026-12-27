import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 };

const asked = [
  {
    kind: "input",
    key: "01KDVDNAZ9GMVY4WD7SY5WV001",
    data: { from: "pico/server", text: "set up the printer" },
  },
  { kind: "run-start", data: {} },
  {
    kind: "model-result",
    data: {
      _tag: "Reply",
      model,
      content: [
        { type: "text", text: "Which printer?" },
        { type: "call", id: "c1", name: "bash", input: { command: "lpstat" } },
      ],
      stop: "end",
      usage,
      seen: 2,
    },
  },
  { kind: "tool-result", data: { call: "c1", failed: false, text: "Asked." } },
  { kind: "wait-for-user", data: {} },
  { kind: "run-end", data: { _tag: "WaitingForUser" } },
];

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a run that waits for the user in the desktop window", (it) => {
  it.effect(
    "shows Waiting for you after its closed steps and never Interrupted, and drops the line once the user answers",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const { id } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", { id: s1, cwd: project, model });
        yield* script("pico/transcript/write", { session: s1, entries: asked });
        yield* script("pico/workspaces/open", { workspace: id, session: s1 });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromTree(window, s1);
        const conversation = window.page.locator('[aria-label="Conversation"]');
        const line = conversation.locator('[role="status"]');
        yield* promise(() =>
          line.filter({ hasText: "Waiting for you" }).waitFor({ timeout: 10_000 }),
        );
        expect(yield* promise(() => conversation.getByText("Interrupted").count())).toBe(0);
        expect(
          yield* promise(() => conversation.getByRole("button", { name: /^Worked for/u }).count()),
        ).toBe(1);
        yield* promise(() => window.page.screenshot({ path: `${home.dir}/waiting.png` }));
        yield* script("pico/loop/send", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WD7SY5WV002",
          text: "the cheap one",
        });
        yield* promise(() =>
          conversation.getByText(replyTo("the cheap one")).waitFor({ timeout: 10_000 }),
        );
        expect(yield* promise(() => conversation.getByText("Waiting for you").count())).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );
});
