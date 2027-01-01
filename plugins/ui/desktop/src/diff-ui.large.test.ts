// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import type { Locator } from "playwright";
import { combined, formatPatch, harborPatch, noNewline, prose } from "../test/diff-ui-patches.ts";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { startSampling, stopSampling } from "../test/frame-sampler.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import { launch, openFromMenu, panels, promise, settled, tabIn } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

const framed = (word: string) =>
  `diff --git a/src/frames.ts b/src/frames.ts\nindex 1111111..2222222 100644\n--- a/src/frames.ts\n+++ b/src/frames.ts\n@@ -1,6 +1,6 @@\n export const first = 1;\n export const second = "two";\n-export const ${word} = 3;\n+export const ${word}Changed = 30; // changed\n export const fourth = 4;\n export const fifth = [5];\n export const sixth = 6;\n`;

const big = `${Array.from({ length: 50_000 }, (_, at) => `+export const b${at} = ${at};`).join("\n")}\n`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the diff view of a patch file in the desktop window", (it) => {
  it.effect(
    "shows a patch as its files with their changes, rows and colors, offers the source, and says why for a file that is no diff or is cut",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        const files: Record<string, string> = {
          "harbor.patch": harborPatch,
          "mails.patch": formatPatch,
          "UPPER.DIFF": harborPatch,
          "marks.patch": noNewline,
          "empty.diff": "",
          "blank.patch": "\n\n",
          "sentence.patch": "diff --git is a command that compares two things\n",
          "annot.patch":
            "diff --git a/a.txt b/a.txt\n--- a/a.txt\n+++ b/a.txt\n@@ -1 +1 @@\n-old\n\\ IMPORTANT unparsed annotation\n+new\n",
          "nested.diff":
            "diff --git a/notes.diff b/notes.diff\n--- a/notes.diff\n+++ b/notes.diff\n@@ -1,2 +1,2 @@\n @@ -1 +1 @@\n-+old line\n++new line\n",
          "spaced.patch":
            "diff --git a/ lead.txt b/new.txt\nsimilarity index 100%\nrename from  lead.txt\nrename to new.txt\n",
          "prose.patch": prose,
          "combined.diff": combined,
          "huge.patch": `diff --git a/huge.ts b/huge.ts\nnew file mode 100644\n--- /dev/null\n+++ b/huge.ts\n@@ -0,0 +1,50000 @@\n${big}`,
        };
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          for (const [name, text] of Object.entries(files))
            await writeFile(`${data}/${name}`, text);
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([
            ...Object.keys(files).map((name) => ({ label: name, path: `${data}/${name}` })),
            { label: "Line 12", path: `${data}/harbor.patch`, line: { from: 12, to: 12 } },
          ]),
        );
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const open = (label: string) =>
          Effect.gen(function* () {
            yield* promise(() => demo.click());
            yield* promise(() => page.getByRole("button", { name: label, exact: true }).click());
          });
        const probe = (css: string) =>
          promise(() =>
            page.evaluate((value) => {
              const each = document.createElement("span");
              each.style.color = value;
              document.body.append(each);
              const color = getComputedStyle(each).color;
              each.remove();
              return color;
            }, css),
          );
        const colorOf = (where: Locator) =>
          promise(() => where.evaluate((each) => getComputedStyle(each).color));

        yield* open("harbor.patch");
        const regions = page.getByRole("region", { name: /^Diff of / });
        yield* settled(
          promise(() => regions.filter({ visible: true }).count()),
          (count) => count > 0,
        );
        const headers = yield* promise(() => page.getByTestId("diff-ui/header").allInnerTexts());
        expect(headers).toStrictEqual([
          "Modified assets/logo.png",
          "Added src/crane.ts",
          "Modified src/dock.ts",
          "Deleted src/gone.ts",
          "Renamed src/pier.ts → src/quay.ts",
        ]);
        expect(yield* promise(() => page.getByText("Binary file", { exact: true }).count())).toBe(
          1,
        );
        const dock = page.getByRole("region", { name: "Diff of src/dock.ts" });
        expect(
          yield* promise(() =>
            dock
              .getByTestId("diff-ui/row")
              .evaluateAll((rows) =>
                rows.map(
                  (row) =>
                    `${row.tagName.toLowerCase()} ${row.getAttribute("data-sign")}${row.getAttribute("data-line")}`,
                ),
              ),
          ),
        ).toStrictEqual(["del -1", "del -2", "ins +1", "ins +2", "div  3", "div  4", "div  5"]);

        const dockRows = dock.getByTestId("diff-ui/row");
        const keyword = dockRows
          .and(page.locator('[data-sign=" "]'))
          .filter({ hasText: "export function dock" })
          .getByText("export", { exact: true });
        yield* settled(
          promise(() => keyword.count()),
          (count) => count > 0,
        );
        expect(yield* colorOf(keyword)).toBe(yield* probe("var(--syntax-keyword)"));
        const mixed = dockRows
          .and(page.locator('[data-sign="+"]'))
          .filter({ hasText: "berths = 14" })
          .getByText("export", { exact: true });
        expect(yield* colorOf(mixed)).toBe(
          yield* probe("color-mix(in oklab, var(--syntax-keyword) 55%, var(--foreground))"),
        );
        const text = yield* promise(() =>
          dock.evaluate((each) => {
            const range = document.createRange();
            range.selectNodeContents(each);
            const selection = getSelection();
            selection?.removeAllRanges();
            selection?.addRange(range);
            return selection?.toString() ?? "";
          }),
        );
        expect(text).toContain(
          '-export const berths = 12;\n-export const tide = "high";\n+export const berths = 14;',
        );
        expect(text.split("\n").filter((line) => /^\d+$/u.test(line))).toStrictEqual([]);

        const tree = yield* promise(async () => {
          const session = await page.context().newCDPSession(page);
          const { nodes } = (await session.send("Accessibility.getFullAXTree")) as {
            nodes: Array<{ role?: { value: string } }>;
          };
          return nodes.map((node) => node.role?.value);
        });
        expect(tree).toContain("insertion");
        expect(tree).toContain("deletion");

        yield* promise(() =>
          page
            .getByRole("radiogroup", { name: "Shown by" })
            .getByRole("radio", { name: "pico/files-ui" })
            .click(),
        );
        const source = page.getByRole("region", { name: "harbor.patch", exact: true });
        const added = source
          .getByTestId("files-ui/chunk")
          .getByText("b/src/dock.ts", { exact: true });
        yield* settled(
          promise(() => added.count()),
          (count) => count > 0,
        );

        yield* open("Line 12");
        yield* promise(() => page.locator('[data-lines="12-12"]').waitFor());
        expect(yield* promise(() => page.getByRole("region", { name: /^Diff of / }).count())).toBe(
          0,
        );

        yield* open("UPPER.DIFF");
        yield* promise(() => page.getByRole("region", { name: "Diff of src/dock.ts" }).waitFor());

        yield* open("spaced.patch");
        const spaced = page.getByTestId("diff-ui/header").filter({ visible: true });
        yield* promise(() => spaced.waitFor());
        expect(yield* promise(() => spaced.innerText())).toBe("Renamed  lead.txt → new.txt");

        yield* open("mails.patch");
        yield* promise(() => page.getByText("Subject: [PATCH 1/2] Raise the berths").waitFor());
        yield* promise(() => page.getByText("Subject: [PATCH 2/2] Note the tide").waitFor());
        expect(yield* promise(() => page.getByRole("region", { name: /^Diff of / }).count())).toBe(
          2,
        );
        expect(
          yield* promise(() =>
            page
              .getByRole("region", { name: /^Diff of / })
              .getByTestId("diff-ui/row")
              .count(),
          ),
        ).toBe(3);

        yield* open("marks.patch");
        const marks = page.getByRole("region", { name: "Diff of a.txt" });
        yield* promise(() => marks.waitFor());
        expect(
          yield* promise(() =>
            marks
              .getByTestId("diff-ui/row")
              .evaluateAll((rows) => rows.map((row) => row.textContent)),
          ),
        ).toStrictEqual([" first", "--- dashes", "+++ plus", "+tab\there"]);

        yield* open("empty.diff");
        yield* promise(() => page.getByText("This file is empty.").waitFor());
        yield* open("blank.patch");
        yield* promise(() =>
          page
            .getByText("No diff found in this file, so it is shown as text.")
            .locator("visible=true")
            .waitFor(),
        );
        expect(
          yield* promise(() =>
            page.getByText("This file is empty.").locator("visible=true").count(),
          ),
        ).toBe(0);
        yield* open("sentence.patch");
        yield* promise(() =>
          page
            .getByText("diff --git is a command that compares two things")
            .locator("visible=true")
            .waitFor(),
        );
        yield* open("annot.patch");
        yield* promise(() =>
          page.getByText("\\ IMPORTANT unparsed annotation").locator("visible=true").waitFor(),
        );
        yield* open("nested.diff");
        const nested = page.getByRole("region", { name: "Diff of notes.diff" });
        yield* promise(() => nested.waitFor());
        const removedInserted = nested
          .getByTestId("diff-ui/row")
          .and(page.locator('[data-sign="-"]'))
          .getByText("old line");
        yield* settled(
          promise(() => removedInserted.count()),
          (count) => count > 0,
        );
        expect(yield* colorOf(removedInserted)).toBe(
          yield* probe("color-mix(in oklab, var(--success) 45%, var(--foreground))"),
        );
        for (const name of ["prose.patch", "combined.diff"]) {
          yield* open(name);
          yield* promise(() =>
            page
              .getByText("No diff found in this file, so it is shown as text.")
              .locator("visible=true")
              .waitFor(),
          );
        }
        yield* promise(() =>
          page.getByText("@@@ -1,2 -1,2 +1,2 @@@").locator("visible=true").waitFor(),
        );

        yield* open("huge.patch");
        yield* promise(() =>
          page
            .getByText(/^Showing the first 1 MiB of /u)
            .locator("visible=true")
            .waitFor(),
        );
        expect(
          yield* promise(() => page.getByRole("region", { name: "Diff of huge.ts" }).count()),
        ).toBe(1);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "draws no frame with plain rows for a hunk with context, removed and added rows, on opening and after a change on disk",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          await writeFile(`${data}/frames.patch`, framed("third"));
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([{ label: "frames.patch", path: `${data}/frames.patch` }]),
        );
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");

        yield* promise(() =>
          startSampling(page, "frames", () => {
            const rows = [
              ...document.querySelectorAll(
                "[role=region][aria-label='Diff of src/frames.ts'] [data-testid='diff-ui/row']",
              ),
            ];
            if (rows.length === 0) return undefined;
            return rows.some((row) => row.querySelector("span span") === null);
          }),
        );
        yield* promise(() => demo.click());
        yield* promise(() =>
          page.getByRole("button", { name: "frames.patch", exact: true }).click(),
        );
        const rows = page
          .getByRole("region", { name: "Diff of src/frames.ts" })
          .getByTestId("diff-ui/row");
        yield* settled(
          promise(() => rows.count()),
          (count) => count === 7,
        );
        yield* Effect.sleep("400 millis");
        const opened = yield* promise(() => stopSampling(page, "frames"));
        expect(opened.seen).toBeGreaterThan(5);
        expect(opened.plain).toBe(0);

        yield* promise(() =>
          startSampling(page, "changed", () => {
            const rows = [
              ...document.querySelectorAll(
                "[role=region][aria-label='Diff of src/frames.ts'] [data-testid='diff-ui/row']",
              ),
            ];
            if (rows.length === 0) return undefined;
            return rows.some((row) => row.querySelector("span span") === null);
          }),
        );
        for (const word of ["third3", "third4", "third5"]) {
          yield* Effect.promise(() => writeFile(`${data}/frames.patch`, framed(word)));
          yield* settled(
            promise(() => page.getByText(`export const ${word}Changed`).count()),
            (count) => count > 0,
          );
          yield* Effect.sleep("300 millis");
        }
        const changed = yield* promise(() => stopSampling(page, "changed"));
        expect(changed.seen).toBeGreaterThan(5);
        expect(changed.plain).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );
});
