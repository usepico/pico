// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, rm, utimes, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { droppingProxy } from "../test/dropping-proxy.ts";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import { pictures } from "../test/files-ui-pictures.ts";
import {
  closeTab,
  launch,
  openFromMenu,
  panels,
  promise,
  settled,
  tabIn,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

const away =
  "pico is not connected. This is the copy kept on this device and may not be the latest.";
const checking = "Checking for a newer version…";
const slowly = 500;

// A text of numbered lines of exactly 1 MiB, one distinct text per seed.
const mebibyte = 1024 * 1024;
const lines = (seed: string) => {
  const text = Array.from({ length: 120_000 }, (_, at) => `${seed} line ${at + 1}`)
    .join("\n")
    .slice(0, mebibyte);
  expect(Buffer.byteLength(text)).toBe(mebibyte);
  return text;
};

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("the file pages of pico/files-ui in the desktop window keep what they showed", (it) => {
  it.effect(
    "show a file opened before at once over a slow connection, check it by hash and draw only a change, with no line on a normal open",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        const files: Record<string, string | Uint8Array> = {
          "notes.md": "# Harbor notes\n\nTide tables for **Monday**.\n",
          "app.ts": "export const harbor = 7;\n",
          "dot.png": pictures.png,
          "page.html": "<!doctype html><p id=harbor>Harbor page</p>",
          "rows.csv": "a,b\n1,2\n",
          "size.bin": Uint8Array.of(7, 0, 1, 2),
          "big.txt": lines("big"),
          "same.txt": "aaaa",
          "chg.png": pictures.png,
        };
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          for (const [name, bytes] of Object.entries(files))
            await writeFile(`${data}/${name}`, bytes);
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo(Object.keys(files).map((name) => ({ label: name, path: `${data}/${name}` }))),
        );
        yield* startDaemon(home);
        const proxy = yield* droppingProxy(home.home);
        const window = yield* launch(proxy.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const open = (name: string) =>
          Effect.andThen(
            promise(() => demo.click()),
            promise(() => page.getByRole("button", { name, exact: true }).click()),
          );
        const body = (name: string) =>
          page.locator(`[role=region][aria-label="${name}"][tabindex="0"]`);
        const shows = {
          "notes.md": () => body("notes.md").getByText("Harbor notes"),
          "app.ts": () => body("app.ts").getByTestId("files-ui/text").filter({ hasText: "harbor" }),
          "dot.png": () => page.locator('img[alt="dot.png"]'),
          "page.html": () => page.frameLocator('iframe[title="page.html"]').locator("#harbor"),
          "rows.csv": () => page.getByRole("table", { name: "columns" }),
          "size.bin": () => page.getByLabel("size", { exact: true }),
          "big.txt": () =>
            body("big.txt").getByTestId("files-ui/text").filter({ hasText: "big line 1\n" }),
        } as const;
        const unconfirmed = page.locator("[role=status]", {
          hasText: /Checking for a newer|not connected/u,
        });
        const closeNamed = (name: string) =>
          promise(() =>
            tabIn(window, 0, name)
              .getByRole("button", { name: /^Close/u })
              .click(),
          );

        // The first open of each file is on a fast connection, and stores what it shows.
        for (const [name, shown] of Object.entries(shows)) {
          yield* open(name);
          yield* promise(() => shown().waitFor({ timeout: 20_000 }));
          yield* closeNamed(name);
        }
        yield* Effect.sleep("3 seconds");

        // A normal open flashes no mark: nothing says it is checking while pico answers within a second.
        yield* promise(() =>
          page.evaluate(() => {
            const seen: Array<string> = [];
            new MutationObserver(() => {
              for (const each of document.querySelectorAll("[role=status]"))
                if (/Checking for a newer|not connected/u.test(each.textContent ?? ""))
                  seen.push(each.textContent ?? "");
            }).observe(document.body, { subtree: true, childList: true, characterData: true });
            Object.assign(window, { statuses: seen });
          }),
        );
        yield* open("notes.md");
        yield* promise(() => shows["notes.md"]().waitFor());
        yield* Effect.sleep("1500 millis");
        expect(
          yield* promise(() =>
            page.evaluate(() => (window as unknown as { statuses: Array<string> }).statuses),
          ),
        ).toStrictEqual([]);
        yield* closeNamed("notes.md");

        // A reopen of a file over 500 ms each way shows it before an answer could come: a round trip is 1 s.
        yield* proxy.slow(slowly);
        for (const [name, shown] of Object.entries(shows)) {
          if (name === "big.txt") continue;
          const started = Date.now();
          yield* open(name);
          yield* promise(() => shown().waitFor({ timeout: 900 }));
          expect(Date.now() - started).toBeLessThan(2 * slowly);
          expect(yield* promise(() => unconfirmed.count())).toBe(0);
          yield* closeNamed(name);
        }

        // After 1 s it says it is checking, and the line goes when pico answers.
        yield* proxy.slow(800);
        yield* open("notes.md");
        yield* promise(() => shows["notes.md"]().waitFor({ timeout: 900 }));
        yield* promise(() => page.getByText(checking).waitFor({ timeout: 2_000 }));
        yield* promise(() =>
          page.getByText(checking).waitFor({ state: "detached", timeout: 5_000 }),
        );
        yield* closeNamed("notes.md");

        // The line below a picture takes no room from it: the picture stays where it is while the line comes.
        yield* open("dot.png");
        const picture = page.locator('img[alt="dot.png"]');
        yield* promise(() => picture.waitFor({ timeout: 900 }));
        yield* Effect.sleep("300 millis");
        const placed = yield* promise(() => picture.boundingBox());
        yield* promise(() => page.getByText(checking).waitFor({ timeout: 2_000 }));
        expect(yield* promise(() => picture.boundingBox())).toStrictEqual(placed);
        yield* promise(() =>
          page.getByText(checking).waitFor({ state: "detached", timeout: 5_000 }),
        );
        expect(yield* promise(() => picture.boundingBox())).toStrictEqual(placed);
        yield* closeNamed("dot.png");

        // Reopening an unchanged 1 MiB file brings less than 4 KB from pico.
        yield* proxy.slow(0);
        yield* proxy.resetTraffic;
        yield* open("big.txt");
        yield* promise(() => shows["big.txt"]().waitFor());
        yield* Effect.sleep("2 seconds");
        const reopened = yield* proxy.traffic;
        expect(reopened.fromPico).toBeLessThan(4 * 1024);

        // A touch, and the same bytes written again, send no content and keep the scroll place and a selection.
        const region = body("big.txt");
        yield* promise(() =>
          region.evaluate((element) => {
            element.scrollTop = 4000;
            const code = element.querySelector('[data-testid="files-ui/text"]');
            const range = document.createRange();
            range.selectNodeContents(code?.firstChild ?? element);
            range.setStart(code?.firstChild ?? element, 100);
            range.setEnd(code?.firstChild ?? element, 160);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(range);
          }),
        );
        const stateOf = () =>
          promise(() =>
            region.evaluate((element) => ({
              top: element.scrollTop,
              selected: getSelection()?.toString() ?? "",
            })),
          );
        const before = yield* stateOf();
        expect(before.selected).toHaveLength(60);
        yield* proxy.resetTraffic;
        const now = new Date();
        yield* Effect.promise(() => utimes(`${data}/big.txt`, now, now));
        yield* Effect.sleep("2500 millis");
        yield* Effect.promise(() => writeFile(`${data}/big.txt`, files["big.txt"] as string));
        yield* Effect.sleep("2500 millis");
        expect((yield* proxy.traffic).fromPico).toBeLessThan(4 * 1024);
        expect(yield* stateOf()).toStrictEqual(before);
        yield* closeNamed("big.txt");

        // The file changes while its tab is closed, with the same size and its mtime put back: the new
        // content shows, and over a slow connection it takes the old one's place with no blank moment.
        yield* open("same.txt");
        yield* promise(() => body("same.txt").getByText("aaaa").waitFor());
        yield* Effect.sleep("1500 millis");
        yield* closeNamed("same.txt");
        const { mtime } = yield* Effect.promise(() =>
          import("node:fs/promises").then((fs) => fs.stat(`${data}/same.txt`)),
        );
        yield* Effect.promise(async () => {
          await writeFile(`${data}/same.txt`, "bbbb");
          await utimes(`${data}/same.txt`, mtime, mtime);
        });
        // A picture changed while its tab was closed: the old one shows first, then the new one, with no blank.
        yield* proxy.slow(0);
        yield* open("chg.png");
        const chg = page.locator('img[alt="chg.png"]');
        yield* promise(() => chg.waitFor());
        yield* Effect.sleep("1500 millis");
        yield* closeNamed("chg.png");
        yield* Effect.promise(() => writeFile(`${data}/chg.png`, pictures.gif));
        yield* proxy.slow(slowly);
        yield* open("chg.png");
        yield* promise(() => chg.waitFor({ timeout: 900 }));
        const oldSrc = yield* promise(() => chg.getAttribute("src"));
        yield* promise(() =>
          page.evaluate(() => {
            const trail: Array<string> = [];
            const read = () =>
              trail.push(
                document.querySelector('img[alt="chg.png"]')?.getAttribute("src") ?? "none",
              );
            new MutationObserver(read).observe(document.body, {
              subtree: true,
              childList: true,
              attributes: true,
            });
            Object.assign(window, { sources: trail });
          }),
        );
        yield* promise(() =>
          page.waitForFunction(
            (was) => document.querySelector('img[alt="chg.png"]')?.getAttribute("src") !== was,
            oldSrc,
            { timeout: 6_000 },
          ),
        );
        const sources = yield* promise(() =>
          page.evaluate(() => (window as unknown as { sources: Array<string> }).sources),
        );
        expect(sources.filter((source) => source === "none")).toStrictEqual([]);
        yield* closeNamed("chg.png");

        yield* proxy.slow(slowly);
        yield* open("same.txt");
        const same = body("same.txt");
        yield* promise(() => same.waitFor({ timeout: 900 }));
        yield* promise(() =>
          page.evaluate(() => {
            const trail: Array<string> = [];
            const read = () =>
              trail.push(
                document.querySelector('[role=region][aria-label="same.txt"][tabindex="0"]')
                  ?.textContent ?? "none",
              );
            new MutationObserver(read).observe(document.body, {
              subtree: true,
              childList: true,
              characterData: true,
            });
            read();
            Object.assign(window, { trail });
          }),
        );
        yield* promise(() => same.getByText("bbbb").waitFor({ timeout: 6_000 }));
        const trail = yield* promise(() =>
          page.evaluate(() => (window as unknown as { trail: Array<string> }).trail),
        );
        expect(trail.filter((state) => state.includes("aaaa")).length).toBeGreaterThan(0);
        expect(
          trail.filter((state) => !state.includes("aaaa") && !state.includes("bbbb")),
        ).toStrictEqual([]);
        yield* proxy.slow(0);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "say pico is not connected over the copy of a viewed file, also after the app starts again, drop the copy of a deleted file and show nothing for a file never viewed",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          await writeFile(`${data}/seen.txt`, "seen text");
          await writeFile(`${data}/gone.txt`, "gone text");
          await writeFile(`${data}/never.txt`, "never text");
          await writeFile(`${data}/.env`, "SECRET=harbor");
          await writeFile(`${data}/id_ed25519`, "key harbor");
        });
        const names = ["seen.txt", "gone.txt", "never.txt", ".env", "id_ed25519"];
        yield* written(
          home.home,
          "files-demo",
          filesDemo(names.map((name) => ({ label: name, path: `${data}/${name}` }))),
        );
        const daemon = yield* startDaemon(home);
        const userData = yield* tempDir;
        const window = yield* launch(home.home, userData);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const open = (name: string) =>
          Effect.andThen(
            promise(() => demo.click()),
            promise(() => page.getByRole("button", { name, exact: true }).click()),
          );
        const body = (name: string) =>
          page.locator(`[role=region][aria-label="${name}"][tabindex="0"]`);
        const contents = {
          "seen.txt": "seen text",
          "gone.txt": "gone text",
          ".env": "SECRET=harbor",
          id_ed25519: "key harbor",
        } as const;
        for (const [name, content] of Object.entries(contents)) {
          yield* open(name);
          yield* promise(() => body(name).getByText(content).waitFor());
          yield* closeTab(window, body(name));
        }
        yield* Effect.sleep("3 seconds");

        yield* Effect.promise(() => rm(`${data}/gone.txt`));
        yield* open("gone.txt");
        yield* promise(() => page.getByText("No file here").waitFor());
        yield* closeTab(window, page.getByText("No file here"));
        yield* Effect.sleep("1 second");
        expect(yield* promise(() => page.getByText("gone text").count())).toBe(0);

        // Two pages are open when pico stops, the one in view and one in a tab that is hidden: both say it.
        const awayInView = page.locator("[role=status]:visible", { hasText: away });
        yield* open("seen.txt");
        yield* promise(() => body("seen.txt").getByText("seen text").waitFor());
        yield* open(".env");
        yield* promise(() => body(".env").getByText("SECRET=harbor").waitFor());
        yield* Effect.sleep("2 seconds");
        expect(yield* promise(() => page.getByText(away).count())).toBe(0);
        yield* daemon.stop;
        yield* promise(() => awayInView.waitFor({ timeout: 10_000 }));
        yield* promise(() => tabIn(window, 0, "seen.txt").click());
        yield* promise(() => body("seen.txt").getByText("seen text").waitFor());
        yield* promise(() => awayInView.waitFor({ timeout: 10_000 }));
        yield* closeTab(window, body("seen.txt"));
        yield* closeTab(window, body(".env"));
        for (const name of ["seen.txt", ".env", "id_ed25519"]) {
          yield* open(name);
          yield* promise(() =>
            body(name)
              .getByText(contents[name as keyof typeof contents])
              .waitFor({ timeout: 10_000 }),
          );
          yield* promise(() => page.getByText(away).waitFor({ timeout: 10_000 }));
          yield* closeTab(window, body(name));
        }
        yield* open("never.txt");
        yield* promise(() =>
          page.getByText("Available when connected to pico").waitFor({ timeout: 10_000 }),
        );
        expect(yield* promise(() => page.getByText(away).count())).toBe(0);
        yield* closeTab(window, page.getByText("Available when connected to pico"));
        yield* open("gone.txt");
        yield* promise(() =>
          page.getByText("Available when connected to pico").waitFor({ timeout: 10_000 }),
        );
        expect(yield* promise(() => page.getByText("gone text").count())).toBe(0);
        yield* closeTab(window, page.getByText("Available when connected to pico"));

        // The app is quit and started again without pico, with the file open in a tab.
        yield* open("seen.txt");
        yield* promise(() => body("seen.txt").getByText("seen text").waitFor());
        yield* Effect.promise(() => window.app.close());
        const again = yield* launch(home.home, userData);
        yield* shownOnLinux(again);
        yield* promise(() =>
          again.page
            .locator('[role=region][aria-label="seen.txt"]')
            .getByText("seen text")
            .waitFor({ timeout: 20_000 }),
        );
        yield* promise(() => again.page.getByText(away).waitFor({ timeout: 10_000 }));

        // pico starts: the line goes and the content is current.
        yield* Effect.promise(() =>
          writeFile(`${data}/seen.txt`, "seen text, written while pico was away"),
        );
        yield* startDaemon(home);
        yield* promise(() =>
          again.page.getByText("written while pico was away").waitFor({ timeout: 30_000 }),
        );
        yield* promise(() =>
          again.page.getByText(away).waitFor({ state: "detached", timeout: 10_000 }),
        );
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "show the text of a path under that path's name only, when one tab goes from a.txt to b.txt",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          await writeFile(`${data}/a.txt`, "text of a");
          await writeFile(`${data}/b.txt`, "text of b");
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo(
            ["a.txt", "b.txt"].map((name) => ({ label: name, path: `${data}/${name}` })),
            "reuse",
          ),
        );
        yield* startDaemon(home);
        const proxy = yield* droppingProxy(home.home);
        const window = yield* launch(proxy.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const press = (name: string) =>
          Effect.andThen(
            promise(() => demo.click()),
            promise(() => page.getByRole("button", { name, exact: true }).click()),
          );
        yield* press("a.txt");
        yield* promise(() => page.getByText("text of a").waitFor());
        yield* promise(() =>
          page.evaluate(() => {
            const pairs: Array<string> = [];
            const read = () => {
              for (const region of document.querySelectorAll('[role=region][aria-label$=".txt"]')) {
                const headings = [
                  ...document.querySelectorAll('[data-testid="files-ui/bar"] h2[title]'),
                ].filter((each) => each.checkVisibility());
                const heading = headings.map(({ textContent }) => textContent).join(",");
                pairs.push(`${heading}|${region.getAttribute("aria-label")}|${region.textContent}`);
              }
            };
            new MutationObserver(read).observe(document.body, {
              subtree: true,
              childList: true,
              characterData: true,
            });
            Object.assign(window, { pairs });
          }),
        );
        yield* proxy.slow(slowly);
        yield* press("b.txt");
        yield* promise(() => page.getByText("text of b").waitFor({ timeout: 10_000 }));
        const pairs = yield* promise(() =>
          page.evaluate(() => (window as unknown as { pairs: Array<string> }).pairs),
        );
        expect(
          pairs.filter((pair) => pair.startsWith("b.txt|") && pair.includes("text of a")),
        ).toStrictEqual([]);
        expect(
          pairs.filter((pair) => pair.startsWith("b.txt|b.txt|") && pair.includes("text of b"))
            .length,
        ).toBeGreaterThan(0);
      }).pipe(Effect.scoped),
    300_000,
  );
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.brokenCopies), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("the file pages on a device that cannot store copies", (it) => {
  it.effect(
    "open files as they did before copies, and fail nowhere on screen",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          await writeFile(`${data}/notes.txt`, "harbor notes");
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([{ label: "notes.txt", path: `${data}/notes.txt` }]),
        );
        const daemon = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const open = Effect.andThen(
          promise(() => demo.click()),
          promise(() => page.getByRole("button", { name: "notes.txt", exact: true }).click()),
        );
        const body = page.locator('[role=region][aria-label="notes.txt"][tabindex="0"]');
        yield* open;
        yield* promise(() => body.getByText("harbor notes").waitFor());
        yield* closeTab(window, body);
        yield* open;
        yield* promise(() => body.getByText("harbor notes").waitFor());
        expect(
          yield* promise(() =>
            page
              .getByRole("alert")
              .filter({ hasText: /read|start|copies/u })
              .allInnerTexts(),
          ),
        ).toStrictEqual([]);
        expect(yield* promise(() => page.locator(".pico-failure").allInnerTexts())).toStrictEqual(
          [],
        );
        yield* daemon.stop;
        yield* closeTab(window, body);
        yield* open;
        yield* promise(() =>
          page.getByText("Available when connected to pico").waitFor({ timeout: 10_000 }),
        );
        expect(
          yield* promise(() =>
            page
              .getByRole("alert")
              .filter({ hasText: /read|start|copies/u })
              .allInnerTexts(),
          ),
        ).toStrictEqual([]);
      }).pipe(Effect.scoped),
    600_000,
  );
});
