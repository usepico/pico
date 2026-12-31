import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, readFile, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, quit, type Window } from "../test/electron.ts";
import {
  openFromMenu,
  panels,
  promise,
  requestsSent,
  sessionRow,
  settled,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const fable = { provider: "anthropic", model: "claude-fable-5" };

const launch = (home: string, userData: string) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
  });

const rowsOf = ({ page }: Window) => page.locator('[aria-label="Conversation"] > div > ol > li');

const rowTexts = (window: Window) =>
  promise(() =>
    rowsOf(window).evaluateAll((rows) =>
      rows.map((row) => {
        // A row far from the view skips its contents, and innerText of those is "".
        const skipped = row.style.contentVisibility;
        row.style.contentVisibility = "visible";
        const text = [...row.children]
          .filter((part) => !part.hasAttribute("data-footer"))
          .map((part) => (part as HTMLElement).innerText)
          .join(" ")
          .replaceAll(/\s+/gu, " ")
          .trim();
        row.style.contentVisibility = skipped;
        return text;
      }),
    ),
  );

const shown = (window: Window, text: string) =>
  promise(() => rowsOf(window).filter({ hasText: text }).first().waitFor({ timeout: 10_000 }));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a switch of the model in the desktop window", (it) => {
  it.effect(
    "shows as one line in its place as it happens, with the model's name and effort and one list of the models beside the model picker's own, the same after pico and the window restart, and once pico/models is off",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const daemon = yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const { id: workspace } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", { id: s1, cwd: project, model: fable });
        yield* script("pico/workspaces/open", { workspace, session: s1 });
        const send = (n: number, text: string) =>
          script("pico/loop/send", { session: s1, id: `01KDVDNAZ9GMVY4WD7SY5WV00${n}`, text });
        const switchTo = (to: { readonly model: string; readonly effort?: string }) =>
          script("pico/loop/set-model", { session: s1, model: { provider: "anthropic", ...to } });
        yield* send(1, "first");

        const userData = yield* tempDir;
        const first = yield* launch(home.home, userData);
        const sent = yield* requestsSent(first);
        const lists = () => sent.filter((each) => each === "Call pico/models/list").length;
        yield* promise(() => first.page.reload());
        yield* settled(panels(first), (layout) => layout.length === 1);
        yield* openFromMenu(first, 0, "Sessions");
        yield* promise(() => sessionRow(first, s1).click());
        yield* shown(first, replyTo("first"));
        const before = ["User first", `Agent ${replyTo("first")}`];
        expect(yield* rowTexts(first)).toStrictEqual(before);
        const chip = first.page.getByRole("button", { name: "Model: Claude Fable 5" });
        yield* promise(() => chip.waitFor());
        expect(lists()).toBe(1);

        yield* switchTo({ model: "claude-opus-5-5", effort: "high" });
        yield* shown(first, "Switched to Claude Opus 5.5 · High");
        yield* send(2, "second");
        yield* shown(first, replyTo("second"));
        yield* switchTo({ model: "claude-sonnet-5" });
        yield* switchTo({ model: "claude-sonnet-5" });
        yield* shown(first, "Switched to Claude Sonnet 5");
        const named = [
          ...before,
          "Switched to Claude Opus 5.5 · High",
          "User second",
          `Agent ${replyTo("second")}`,
          "Switched to Claude Sonnet 5",
        ];
        expect(yield* rowTexts(first)).toStrictEqual(named);
        expect(lists()).toBe(2);

        yield* quit(first);
        yield* daemon.stop;
        const restarted = yield* startDaemon(home);
        const second = yield* launch(home.home, userData);
        yield* shown(second, "Switched to Claude Sonnet 5");
        expect(yield* rowTexts(second)).toStrictEqual(named);

        // The window saves the list of models one second after it came.
        yield* Effect.sleep("1500 millis");
        yield* restarted.stop;
        const file = `${home.home}/user/pico.toml`;
        const off = '[plugins."@usepico/models"]\nenabled = false\n';
        yield* writeFile(file, `${yield* readFile(file)}${off}`);
        const again = yield* startDaemon(home);
        expect(again.report).toMatch(/^@usepico\/models .* off +disabled in pico\.toml$/mu);
        yield* promise(() => second.page.reload());
        yield* shown(second, "Switched to Claude Sonnet 5");
        expect(yield* rowTexts(second)).toStrictEqual(named);
      }).pipe(Effect.scoped),
    180_000,
  );
});
