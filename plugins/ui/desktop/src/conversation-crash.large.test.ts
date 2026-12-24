import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, readFile, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import {
  click,
  openFromMenu,
  panels,
  promise,
  settled,
  shownIn,
  texts,
} from "../test/layout-window.ts";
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

  it.effect(
    "shows each message sent with Enter or Send in one row, and once pico/composer-ui is turned off and pico restarts, the same rows and one line in place of the message field, while the tree still opens a session",
    () =>
      Effect.gen(function* () {
        const { dir, home, env } = yield* picoHomeWith();
        const daemon = yield* startDaemon({ home, env });
        const script = yield* scriptOn(home);
        const project = `${dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        const first = "01KDVDNA006WS0A7AS7VS1T4S1";
        const second = "01KDVDNA006WS0A7AS7VS1T4S2";
        for (const id of [first, second]) {
          const model = { provider: "anthropic", model: "claude-fable-5" };
          yield* script("pico/loop/create", { id, cwd: project, model });
          yield* script("pico/workspaces/open", { workspace, session: id });
        }
        const id = "01KDVDNAZ9GMVY4WD7SY5WZ004";
        yield* script("pico/loop/send", { session: second, id, text: "elsewhere" });

        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "pico/workspaces-ui/tree");
        const tree = window.page.locator('nav[aria-label="Sessions"]');
        const opened = (session: string) =>
          Effect.as(
            promise(() => tree.getByRole("button", { name: session }).click()),
            window.page.locator(`section[aria-label="Session ${session}"]`),
          );
        const rowsOf = (shown: Locator) =>
          texts(shown.locator('[aria-label="Conversation"] > ol > li p'));
        const status = promise(() => window.page.locator("#root").getByRole("status").innerText());

        const shown = yield* opened(first);
        const field = shown.getByRole("textbox", { name: "Message" });
        const answered = (text: string) =>
          promise(() => shown.getByText(replyTo(text)).waitFor({ timeout: 5_000 }));
        yield* promise(() => field.fill("by enter"));
        yield* promise(() => field.press("Enter"));
        yield* answered("by enter");
        yield* promise(() => field.fill("by button"));
        yield* click(shown, "Send");
        yield* answered("by button");
        const rows = ["by enter", replyTo("by enter"), "by button", replyTo("by button")];
        expect(yield* rowsOf(shown)).toStrictEqual(rows);

        yield* daemon.stop;
        yield* settled(status, (now) => now === "Disconnected");
        const file = `${home}/user/pico.toml`;
        const off = '[plugins."@usepico/composer-ui"]\nenabled = false\n';
        yield* writeFile(file, `${yield* readFile(file)}${off}`);
        const restarted = yield* startDaemon({ home, env });
        expect(restarted.report).toMatch(
          /^@usepico\/composer-ui .* off +disabled in pico\.toml$/mu,
        );
        yield* settled(status, (now) => now === "Connected");
        const missing = shown.getByText("The message field is not available");
        yield* promise(() => missing.waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => missing.count())).toBe(1);
        expect(yield* promise(() => shown.getByRole("textbox").count())).toBe(0);
        yield* settled(rowsOf(shown), (now) => now.length >= rows.length);
        expect(yield* rowsOf(shown)).toStrictEqual(rows);

        const other = yield* opened(second);
        yield* promise(() => other.getByText(replyTo("elsewhere")).waitFor({ timeout: 5_000 }));
        expect(yield* rowsOf(other)).toStrictEqual(["elsewhere", replyTo("elsewhere")]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
