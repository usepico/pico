import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { homeWithEdits, launch, openCall, s1 } from "../test/edit-home.ts";
import { BuiltApp, type Window } from "../test/electron.ts";
import { promise } from "../test/layout-window.ts";
import { editing, FirstParty, saying, startDaemon } from "../test/pico.ts";

interface Entry {
  readonly kind: string;
  readonly data: {
    readonly call?: string;
    readonly failed?: boolean;
    readonly output?: Record<string, string>;
  };
}

// Rows as the stored diff string gives them, read here by a pattern of the test's own.
const rowsOfString = (diff: string) =>
  diff.split("\n").map((line) => {
    const [, sign, number, text] = /^([ +-])(\d+)\|(.*)$/su.exec(line) ?? [];
    return [sign, number, text];
  });

const rowsShown = (region: Locator) =>
  promise(() =>
    region
      .getByTestId("diff-ui/row")
      .evaluateAll((rows) =>
        rows.map((row) => [
          row.getAttribute("data-sign"),
          row.getAttribute("data-line"),
          row.textContent?.slice(1),
        ]),
      ),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the diff of an edit in the desktop window", (it) => {
  it.effect(
    "shows an edit run by pico's tool as the stored diff, a failed one and a deleted file as they are, also after pico restarts and the page loads again",
    () =>
      Effect.gen(function* () {
        const { home, daemon, script, run, callAt, tagOf, write } = yield* homeWithEdits();
        const lines = Array.from({ length: 60 }, (_, n) => `line ${n + 1}\ttab | pipe`);
        yield* write("a.txt", `${lines.join("\n")}\n`);
        yield* write("gone.txt", "gone one\ngone two\n");
        yield* write("m.txt", "one\ntwo\n");
        const tag = yield* tagOf("a.txt");
        yield* run(editing(`[a.txt#${tag}]\nPUT 5.=5:\n+changed\nPUT 40.=40:\n+x\n+y\n`));
        yield* run(editing(`[a.txt#0000]\nPUT 1.=1:\n+nope\n`));
        const goneTag = yield* tagOf("gone.txt");
        yield* run(editing(`[gone.txt#${goneTag}]\nREM\n`));
        const mTag = yield* tagOf("m.txt");
        yield* run(editing(`[m.txt#${mTag}]\nMV moved.txt\n`));

        const [edited, failedCall, deletedCall, movedCall] = [
          yield* callAt(0),
          yield* callAt(1),
          yield* callAt(2),
          yield* callAt(3),
        ];
        const { entries } = (yield* script("pico/transcript/read", {
          session: s1,
          limit: 1000,
        })) as unknown as { readonly entries: ReadonlyArray<Entry> };
        const results = entries.filter(({ kind }) => kind === "tool-result");
        const [first, failed, deleted, moved] = results.map(({ data }) => data);
        expect(Object.keys(first?.output ?? {}).sort()).toStrictEqual(["diff", "path", "tag"]);
        expect(failed?.failed).toBe(true);
        expect(Object.keys(deleted?.output ?? {}).sort()).toStrictEqual(["diff", "path"]);
        expect(moved?.output?.["diff"]).toBe("");
        const stored = first?.output?.["diff"] ?? "";
        expect(stored).toContain("+5|changed");

        const window = yield* launch(home.home);
        const check = (window: Window) =>
          Effect.gen(function* () {
            const work = yield* openCall(window, edited);
            const region = work.getByRole("region", { name: "Diff" });
            yield* promise(() => region.waitFor({ timeout: 10_000 }));
            expect(yield* rowsShown(region)).toStrictEqual(rowsOfString(stored));
            expect(yield* promise(() => region.locator('[role="separator"]').count())).toBe(1);
            expect(
              yield* promise(() => work.getByText(first?.output?.["path"] ?? "").count()),
            ).toBe(1);
            const tree = yield* promise(() => region.ariaSnapshot());
            expect(tree).toContain("deletion");
            expect(tree).toContain("insertion");
            const button = work.locator('button[aria-label="edit"]');
            const described = yield* promise(() =>
              button.evaluate((el) => {
                const target = document.getElementById(el.getAttribute("aria-describedby") ?? "");
                return { text: target?.textContent ?? "", hidden: target?.hidden ?? false };
              }),
            );
            expect(described).toStrictEqual({ text: "[a.txt#D818]", hidden: true });
            const shown = yield* promise(() => button.innerText());
            expect(shown.split("a.txt#D818").length).toBe(2);
            return { work, region };
          });
        yield* check(window);
        yield* promise(() => window.page.reload());
        yield* check(window);

        yield* daemon.stop;
        const second = yield* startDaemon(home);
        yield* promise(() => window.page.reload());
        yield* check(window);

        yield* second.stop;
        yield* promise(() => window.page.reload());
        yield* check(window);
        const unopened = yield* openCall(window, failedCall);
        yield* promise(() =>
          unopened.getByText("Available when connected to pico").waitFor({ timeout: 10_000 }),
        );
        expect(yield* promise(() => unopened.getByRole("region", { name: "Diff" }).count())).toBe(
          0,
        );
        yield* startDaemon(home);
        yield* promise(() => window.page.reload());

        const failedWork = yield* openCall(window, failedCall);
        yield* promise(() =>
          failedWork
            .getByLabel("Result")
            .filter({ hasText: "Failed:" })
            .waitFor({ timeout: 10_000 }),
        );
        expect(yield* promise(() => failedWork.getByRole("region", { name: "Diff" }).count())).toBe(
          0,
        );

        const deletedWork = yield* openCall(window, deletedCall);
        const gone = deletedWork.getByRole("region", { name: "Diff" });
        yield* promise(() => gone.waitFor({ timeout: 10_000 }));
        expect(yield* rowsShown(gone)).toStrictEqual(rowsOfString(deleted?.output?.["diff"] ?? ""));
        expect(
          yield* promise(() => deletedWork.getByText("Deleted", { exact: true }).count()),
        ).toBe(1);

        const movedWork = yield* openCall(window, movedCall);
        yield* promise(() =>
          movedWork.getByText("Moved to moved.txt").waitFor({ timeout: 10_000 }),
        );
        expect(yield* promise(() => movedWork.getByRole("region", { name: "Diff" }).count())).toBe(
          0,
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "draws an edit as any tool call when pico/files-ui is off, which turns pico/diff-ui and pico/edit-ui off with it",
    () =>
      Effect.gen(function* () {
        const { home, run, callAt, tagOf, write } = yield* homeWithEdits(
          '[plugins."@usepico/files-ui"]\nenabled = false\n',
        );
        yield* write("a.txt", "one\ntwo\n");
        const tag = yield* tagOf("a.txt");
        yield* run(editing(`[a.txt#${tag}]\nPUT 2.=2:\n+changed\n`));
        const window = yield* launch(home.home);
        const work = yield* openCall(window, yield* callAt(0));
        yield* promise(() => work.getByLabel("Input").filter({ hasText: "[a.txt#" }).waitFor());
        expect(yield* promise(() => work.getByRole("region", { name: /^Diff/u }).count())).toBe(0);
        expect(yield* promise(() => work.getByTestId("diff-ui/row").count())).toBe(0);
        yield* promise(() => work.getByLabel("Result").filter({ hasText: "changed" }).waitFor());
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps the selection made in an edit's diff while a run adds text below it",
    () =>
      Effect.gen(function* () {
        const { home, run, callAt, tagOf, write } = yield* homeWithEdits();
        yield* write(
          "a.ts",
          `${Array.from({ length: 12 }, (_, n) => `export const n${n} = ${n};`).join("\n")}\n`,
        );
        const tag = yield* tagOf("a.ts");
        yield* run(editing(`[a.ts#${tag}]\nPUT 5.=5:\n+export const changed = true;\n`));
        const window = yield* launch(home.home);
        const work = yield* openCall(window, yield* callAt(0));
        const region = work.getByRole("region", { name: "Diff" });
        yield* promise(() => region.waitFor({ timeout: 10_000 }));
        yield* promise(() =>
          region
            .getByTestId("diff-ui/row")
            .filter({ hasText: "export const changed" })
            .getByText("export", { exact: true })
            .waitFor(),
        );
        const picked = yield* promise(() =>
          region.evaluate((each) => {
            const range = document.createRange();
            range.selectNodeContents(each);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(range);
            const kept: Array<string> = [];
            const watch = new MutationObserver(() => kept.push(getSelection()?.toString() ?? ""));
            watch.observe(document.body, { subtree: true, childList: true, characterData: true });
            (window as unknown as { kept: Array<string> }).kept = kept;
            (window as unknown as { watch: MutationObserver }).watch = watch;
            return getSelection()?.toString() ?? "";
          }),
        );
        expect(picked).toContain("+export const changed = true;");
        const words = Array.from({ length: 120 }, (_, n) => `word${n}`).join(" ");
        yield* run(saying(words));
        yield* promise(() =>
          window.page
            .getByTestId("conversation-ui/row")
            .and(window.page.locator('[data-type="pico/conversation-ui/assistant"]'))
            .getByText("word119")
            .waitFor(),
        );
        const during = yield* promise(() =>
          window.page.evaluate(() => {
            const { kept, watch } = window as unknown as {
              kept: Array<string>;
              watch: MutationObserver;
            };
            watch.disconnect();
            return kept;
          }),
        );
        expect(during.length).toBeGreaterThan(3);
        expect(during.filter((text) => text !== picked)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    300_000,
  );
});
