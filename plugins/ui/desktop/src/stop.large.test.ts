import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };

// The background once its transition is over.
const fill = async (button: Locator) => {
  let last = "";
  for (let tries = 0; tries < 50; tries += 1) {
    const now = await button.evaluate((element) => getComputedStyle(element).backgroundColor);
    if (now === last) return now;
    last = now;
    await button.page().waitForTimeout(100);
  }
  throw new Error("the button's background keeps changing");
};

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the Stop button in the desktop window", (it) => {
  it.effect(
    "stops the open run from the message box when the field is empty, turns to Send with text, and leaves the conversation ready for the next message",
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
        yield* script("pico/workspaces/open", { workspace: id, session: s1 });
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromTree(window, s1);
        const { page } = window;
        const conversation = page.locator('[aria-label="Conversation"]');
        const field = page.getByRole("textbox", { name: "Message" });
        const stop = page.getByRole("button", { name: "Stop", exact: true });
        const sendButton = page.getByRole("button", { name: "Send", exact: true });

        yield* promise(() => sendButton.waitFor());
        expect(yield* promise(() => stop.count())).toBe(0);

        yield* promise(() => field.fill("tool: sleep 300"));
        yield* promise(() => sendButton.click());
        yield* promise(() => stop.waitFor({ timeout: 20_000 }));

        const stopFill = yield* promise(() => fill(stop));

        yield* promise(() => field.fill("one more"));
        yield* promise(() => sendButton.waitFor());
        expect(yield* promise(() => fill(sendButton))).toBe(stopFill);
        expect(yield* promise(() => stop.count())).toBe(0);
        yield* promise(() => field.fill(""));
        yield* promise(() => stop.waitFor());

        yield* promise(() => stop.click());
        yield* promise(() => conversation.getByText("Interrupted").waitFor({ timeout: 20_000 }));
        yield* promise(() => sendButton.waitFor());
        expect(yield* promise(() => stop.count())).toBe(0);
        expect(yield* promise(() => page.getByText("Stopping failed").count())).toBe(0);

        yield* promise(() => field.fill("are you there"));
        yield* promise(() => sendButton.click());
        yield* promise(() =>
          conversation.getByText(replyTo("are you there")).waitFor({ timeout: 20_000 }),
        );
        const lastRequest = yield* Schema.encodeUnknownEffect(
          Schema.fromJsonString(Schema.Unknown),
        )(home.requests.at(-1)?.body);
        expect(lastRequest).toContain("tool: sleep 300");
        expect(yield* promise(() => stop.count())).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );
});
