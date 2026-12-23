import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "../test/daemon.ts";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { click, openFromMenu, panels, promise, settled, shownIn } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const enabled = (name: string) => `[plugins."${name}"]\nenabled = true\n`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a conversation whose views crash in the desktop window", (it) => {
  it.effect(
    "shows a row whose view throws and a row no plugin draws as one line of text each, and the replies as plain text while the replacement of Markdown does not start, with every other row drawn, also in a second tab of the conversation",
    () =>
      Effect.gen(function* () {
        const { dir, home, env } = yield* picoHomeWith(
          enabled("@acme/crashing-row-ui") + enabled("@acme/crashing-md-ui"),
        );
        yield* startDaemon({ home, env });
        const script = yield* scriptOn(home);
        const session = "01KDVDNA006WS0A7AS7VS1T4S1";
        const project = `${dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", {
          id: session,
          cwd: project,
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/workspaces/open", { workspace, session });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        const openSession = Effect.gen(function* () {
          yield* openFromMenu(window, 0, "pico/workspaces-ui/tree");
          const tree = yield* shownIn(window, 0);
          yield* promise(() => tree.getByRole("button", { name: session }).click());
        });
        yield* openSession;
        const conversations = window.page.locator('[aria-label="Conversation"]');
        const rows = conversations.first().locator(":scope > ol > li");
        const send = (id: string, text: string) =>
          Effect.andThen(
            script("pico/loop/send", { session, id: `01KDVDNAZ9GMVY4WD7SY5WZ${id}`, text }),
            promise(() => rows.getByText(replyTo(text)).waitFor({ timeout: 5_000 })),
          );
        yield* send("001", "**hi** there");
        yield* script("pico/transcript/write", {
          session,
          entries: [{ kind: "acme-crash", data: { text: "a" } }],
        });
        yield* send("002", "still here");
        yield* script("pico/transcript/write", {
          session,
          entries: [{ kind: "acme-odd", data: { n: 1 } }],
        });
        yield* send("003", "and here");

        const shown = (nth: number) =>
          promise(() =>
            conversations
              .nth(nth)
              .locator(":scope > ol > li")
              .evaluateAll((all) =>
                all.map((row) => [...row.querySelectorAll("p")].map((each) => each.textContent)),
              ),
          );
        const drawn = [
          ["**hi** there"],
          ["Reply to: **hi** there"],
          ['acme/crashing-row-ui/crash: {"text":"a"}'],
          ["still here"],
          ["Reply to: still here"],
          ['acme-odd: {"n":1}'],
          ["and here"],
          ["Reply to: and here"],
        ];
        expect(yield* shown(0)).toStrictEqual(drawn);

        // The second tab has the rows when it mounts, so the window's copy of effect draws them. In
        // the first they came later, and conversation-ui's own copy drew them.
        yield* click(window.page.locator(".pico-spaces"), "New Space");
        yield* openSession;
        yield* settled(
          promise(() => conversations.count()),
          (count) => count === 2,
        );
        yield* settled(shown(1), (all) => all.length > 0);
        expect(yield* shown(1)).toStrictEqual(drawn);
      }).pipe(Effect.scoped),
    180_000,
  );
});
