import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { readFile, writeFile } from "@usepico/ui-page/testing";
import { homeWithEdits, launch } from "../test/edit-home.ts";
import { BuiltApp, type Window } from "../test/electron.ts";
import { promise, settled, statusOf } from "../test/layout-window.ts";
import { editing, FirstParty, startDaemon } from "../test/pico.ts";
import { stepsRowWith } from "../test/steps-row.ts";

const enabled = (name: string, on: boolean) => `[plugins."${name}"]\nenabled = ${on}\n`;

// The seqs of the bash call's result and of the edit call's result.
interface Calls {
  readonly bash: number;
  readonly edit: number;
}

// Opens each step of the session's runs and the call in it.
const openAll = (window: Window, calls: Calls, tool: "bash" | "edit") =>
  Effect.gen(function* () {
    for (const seq of [calls.bash, calls.edit]) {
      const one = stepsRowWith(window, seq);
      yield* promise(async () => {
        const expanded = await one
          .getByRole("button", { name: /^Worked for/u })
          .getAttribute("aria-expanded");
        if (expanded !== "true") await one.getByRole("button", { name: /^Worked for/u }).click();
      });
    }
    const steps = stepsRowWith(window, calls[tool]);
    const call = steps.getByRole("button", { name: tool, exact: true });
    yield* promise(async () => {
      if ((await call.getAttribute("aria-expanded")) !== "true") await call.click();
    });
    return steps;
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("a user's plugin that draws tools in the desktop window", (it) => {
  it.effect(
    "draws bash with Markdown beside pico's diff of edit, takes edit from pico in a second version and gives it back when that plugin is off, without restarting the app, and still shows the views inside a plugin that replaced the tool call's row",
    () =>
      Effect.gen(function* () {
        const toml =
          enabled("@acme/shell-ui", true) +
          enabled("@acme/tool-rows-ui", true) +
          enabled("@acme/diff-ui", false);
        const { home, daemon: first, run, callAt, tagOf, write } = yield* homeWithEdits(toml);
        let daemon = first;
        yield* write("src.ts", "const a = 1;\nconst b = 2;\nconst c = 3;\n");
        yield* run("tool: echo hello harbor");
        const tag = yield* tagOf("src.ts");
        yield* run(editing(`[src.ts#${tag}]\nPUT 2.=2:\n+const b = 20;\n+const d = 4;\n`));
        const calls: Calls = { bash: yield* callAt(0), edit: yield* callAt(1) };
        const window = yield* launch(home.home);

        const bash = yield* openAll(window, calls, "bash");
        const shell = bash.locator('section[aria-label="Shell"]');
        yield* promise(() => shell.locator("strong").waitFor({ timeout: 10_000 }));
        expect(yield* promise(() => shell.locator("strong").innerText())).toBe(
          "$ echo hello harbor",
        );
        expect(yield* promise(() => shell.locator("pre code").innerText())).toContain(
          "hello harbor",
        );
        expect(yield* promise(() => bash.locator("[data-marked]").count())).toBe(1);
        expect(yield* promise(() => bash.getByLabel("Input").count())).toBe(0);

        const edit = yield* openAll(window, calls, "edit");
        yield* promise(() =>
          edit.getByRole("region", { name: "Diff" }).waitFor({ timeout: 10_000 }),
        );
        expect(yield* promise(() => edit.locator("[data-marked]").count())).toBe(1);

        const restartWith = (diffUi: boolean) =>
          Effect.gen(function* () {
            yield* daemon.stop;
            yield* settled(statusOf(window), (status) => status === "Disconnected", "30 seconds");
            const file = `${home.home}/user/pico.toml`;
            const text = (yield* readFile(file)).replace(enabled("@acme/diff-ui", !diffUi), "");
            yield* writeFile(file, `${text}${enabled("@acme/diff-ui", diffUi)}`);
            const loaded = window.page.waitForEvent("load", { timeout: 60_000 });
            daemon = yield* startDaemon(home);
            yield* settled(statusOf(window), (status) => status === "Connected", "30 seconds");
            yield* promise(() => loaded);
            yield* promise(() =>
              window.page.locator('[aria-label="Conversation"]').waitFor({ timeout: 60_000 }),
            );
          });
        yield* restartWith(true);
        yield* openAll(window, calls, "bash");
        yield* openAll(window, calls, "edit");
        yield* promise(() => window.page.getByLabel("Edit summary").waitFor({ timeout: 15_000 }));
        expect(yield* promise(() => window.page.getByLabel("Edit summary").innerText())).toMatch(
          /src\.ts: 3 lines changed$/u,
        );
        expect(
          yield* promise(() => window.page.getByRole("region", { name: "Diff" }).count()),
        ).toBe(0);
        yield* promise(() =>
          stepsRowWith(window, calls.bash)
            .locator('section[aria-label="Shell"]')
            .waitFor({ timeout: 15_000 }),
        );
        expect(
          yield* promise(() =>
            stepsRowWith(window, calls.bash).locator('section[aria-label="Shell"]').count(),
          ),
        ).toBe(1);

        yield* restartWith(false);
        yield* openAll(window, calls, "edit");
        yield* promise(() =>
          window.page.getByRole("region", { name: "Diff" }).waitFor({ timeout: 15_000 }),
        );
        expect(yield* promise(() => window.page.getByLabel("Edit summary").count())).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );
});
