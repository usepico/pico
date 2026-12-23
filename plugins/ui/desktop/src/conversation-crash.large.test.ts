import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "../test/daemon.ts";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const enabled = (name: string) => `[plugins."${name}"]\nenabled = true\n`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a conversation whose views crash in the desktop window", (it) => {
  it.effect(
    "shows a row whose view throws as one line of text, and the replies as plain text while the replacement of Markdown does not start, with every other row drawn",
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
        yield* openFromMenu(window, 0, "pico/workspaces-ui/tree");
        yield* promise(() => window.page.getByRole("button", { name: session }).click());
        const rows = window.page.locator('[aria-label="Conversation"] > ol > li');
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

        expect(
          yield* promise(() =>
            rows.evaluateAll((all) =>
              all.map((row) => [...row.querySelectorAll("p")].map((each) => each.textContent)),
            ),
          ),
        ).toStrictEqual([
          ["**hi** there"],
          ["Reply to: **hi** there"],
          ['acme/crashing-row-ui/crash: {"text":"a"}'],
          ["still here"],
          ["Reply to: still here"],
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
