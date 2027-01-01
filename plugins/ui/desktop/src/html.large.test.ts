// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, readdir, rm, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, saying, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };
const assistant = "pico/conversation-ui/assistant";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WX${String(++inputs).padStart(3, "0")}`;

const pixel = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
);

const late = (pad: number, after: number) => `<!doctype html>
<h1>Late page</h1><div id="pad"></div>
<script>setTimeout(() => { document.getElementById("pad").style.height = "${pad}px"; }, ${after});</script>`;

const growable = `<!doctype html><h1>Growable page</h1><div id="pad"></div>`;

const tides = (heading: string) => `<!doctype html>
<h1>${heading}</h1><p id="out">idle</p><button id="go">Count</button>
<script>
let clicks = 0;
document.getElementById("go").onclick = () => { document.getElementById("out").textContent = "clicks: " + (clicks += 1); };
</script>`;

const launch = (home: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    return window;
  });

const replies = ({ page }: Window) =>
  page.getByTestId("conversation-ui/row").and(page.locator(`[data-type="${assistant}"]`));

const frameOf = ({ page }: Window, title: string) =>
  page.frameLocator(`iframe[title="${title}"]:not([inert])`);

const session = (toml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(toml);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/w`;
    yield* promise(() => mkdir(project, { recursive: true }));
    const { id } = (yield* script("pico/workspaces/create", {
      name: "w",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    let said = 0;
    const say = (text: string) =>
      Effect.gen(function* () {
        said += 1;
        yield* script("pico/loop/send", { session: s1, id: inputId(), text: saying(text) });
        yield* settled(
          script("pico/transcript/read", { session: s1, limit: 1000 }),
          (read) => JSON.stringify(read).split('"kind":"run-end"').length - 1 >= said,
        );
      });
    const entries = Effect.map(
      script("pico/transcript/read", { session: s1, limit: 1000 }),
      (read) =>
        (
          read as {
            entries: ReadonlyArray<{
              kind: string;
              data: { embeds?: ReadonlyArray<{ path: string; type: string }> };
            }>;
          }
        ).entries,
    );
    return { home, daemon, script, project, say, entries };
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the HTML page of a reply in the desktop window", (it) => {
  it.effect(
    "shows the page between the paragraphs and runs it, keeps each version in its own message after the file changes and is gone and the app restarts, and opens its copy beside the conversation",
    () =>
      Effect.gen(function* () {
        const { home, daemon, project, say, entries } = yield* session();
        const file = `${project}/tides.html`;
        yield* promise(() => writeFile(file, tides("Harbor tides")));
        yield* say(`Before\n\n![Tides](${file})\n\nAfter`);
        const window = yield* launch(home.home);
        const afterReply = () => replies(window).filter({ hasText: "After" });
        yield* promise(() => afterReply().getByText("After").waitFor({ timeout: 20_000 }));
        const page = frameOf(window, "Tides");
        yield* promise(() => page.locator("h1").waitFor({ timeout: 20_000 }));
        expect(yield* promise(() => page.locator("h1").innerText())).toBe("Harbor tides");
        const order = yield* promise(() =>
          afterReply().evaluate((li) => {
            const nodes = [...li.querySelectorAll("p, iframe")];
            return nodes.map((node) => (node.tagName === "IFRAME" ? "page" : node.textContent));
          }),
        );
        expect(order.filter((part) => part !== "")).toStrictEqual([
          "Before",
          "TidesOpen",
          "page",
          "After",
        ]);
        yield* settled(
          promise(async () => {
            await page.locator("#go").hover();
            return (await page.locator("#go:hover").count()) > 0;
          }),
          (hovered) => hovered,
          "20 seconds",
        );
        yield* promise(() => page.locator("#go").click());
        yield* settled(
          promise(() => page.locator("#out").innerText()),
          (text) => text === "clicks: 1",
        );
        const stored = (yield* entries).find(({ kind }) => kind === "model-result")?.data.embeds;
        expect(stored?.map(({ path, type }) => [path, type])).toStrictEqual([
          [file, "pico/html/page"],
        ]);

        yield* promise(() => writeFile(file, tides("Changed")));
        yield* say(`Again\n\n![Tides](${file})`);
        yield* promise(() => rm(file));
        yield* daemon.stop;
        yield* startDaemon(home);
        const again = yield* launch(home.home);
        const inReply = (text: string) =>
          replies(again)
            .filter({ hasText: text })
            .frameLocator('iframe[title="Tides"]:not([inert])');
        yield* promise(() =>
          inReply("After")
            .getByRole("heading", { name: "Harbor tides" })
            .waitFor({ timeout: 30_000 }),
        );
        yield* promise(() =>
          inReply("Again").getByRole("heading", { name: "Changed" }).waitFor({ timeout: 30_000 }),
        );

        yield* promise(() =>
          replies(again)
            .filter({ hasText: "After" })
            .getByRole("button", { name: "Open Tides" })
            .click(),
        );
        yield* settled(panels(again), (shown) =>
          shown.flat().some((tab) => tab.startsWith("tides.html")),
        );
        yield* promise(() =>
          again.page
            .frameLocator('iframe[title="tides.html"]:not([inert])')
            .getByRole("heading", { name: "Harbor tides" })
            .waitFor({ timeout: 20_000 }),
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "leaves a missing file, a folder, a file over a mebibyte, a web page and a live link as links, shows the rest of the reply, and says so for a damaged copy",
    () =>
      Effect.gen(function* () {
        const { home, project, say, entries } = yield* session();
        yield* promise(() => mkdir(`${project}/x.html`));
        yield* promise(() => writeFile(`${project}/big.html`, "a".repeat(1024 * 1024 + 1)));
        yield* promise(() => writeFile(`${project}/ok.html`, tides("Fine")));
        yield* promise(() => writeFile(`${project}/a b.html`, tides("Spaced")));
        yield* promise(() => writeFile(`${project}/pic.png`, pixel));
        yield* say(
          [
            "![Missing](none.html)",
            "![Folder](x.html)",
            "![Big](big.html)",
            "![Web](https://example.com/x.html)",
            "[Live](ok.html)",
            "![Fine](ok.html)",
            "![Spaced](a%20b.html)",
            "![Pic](pic.png)",
            "Tail",
          ].join(" "),
        );
        const stored = (yield* entries).find(({ kind }) => kind === "model-result")?.data.embeds;
        expect(stored?.map(({ path }) => path)).toStrictEqual(["ok.html", "a%20b.html", "pic.png"]);
        const window = yield* launch(home.home);
        const reply = replies(window);
        yield* promise(() => reply.getByText("Tail").waitFor({ timeout: 20_000 }));
        yield* promise(() =>
          frameOf(window, "Fine")
            .getByRole("heading", { name: "Fine" })
            .waitFor({ timeout: 20_000 }),
        );
        yield* promise(() =>
          reply
            .getByRole("img", { name: "Pic" })
            .evaluate((img: HTMLImageElement) => img.decode().then(() => img.naturalWidth)),
        );
        const links = yield* promise(() => reply.getByRole("link").allInnerTexts());
        expect(links).toStrictEqual(["Missing", "Folder", "Big", "Web", "Live"]);

        const data = `${home.home}/data`;
        const copies = yield* promise(async () => {
          const found: Array<string> = [];
          for (const entry of await readdir(data, { recursive: true }))
            if (entry.endsWith("/ok.html")) found.push(`${data}/${entry}`);
          return found;
        });
        expect(copies).toHaveLength(1);
        yield* promise(() => writeFile(copies[0] ?? "", "damaged"));
        yield* promise(() => window.page.reload());
        yield* promise(() =>
          window.page
            .getByRole("alert")
            .filter({
              hasText: "The page could not be loaded: the page file is missing or damaged",
            })
            .waitFor({ timeout: 30_000 }),
        );
        yield* promise(() =>
          frameOf(window, "Spaced")
            .getByRole("heading", { name: "Spaced" })
            .waitFor({ timeout: 20_000 }),
        );
        expect(yield* promise(() => reply.getByText("Tail").count())).toBe(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "gives the model its prompt text only while pico/html is on, and a reply written while it is off keeps a link and no embed",
    () =>
      Effect.gen(function* () {
        const { home, daemon, project, say } = yield* session();
        yield* promise(() => writeFile(`${project}/ok.html`, tides("Fine")));
        const promptText = "theme tokens are set on :root";
        const carries = (from: number) =>
          home.requests.slice(from).map(({ body }) => JSON.stringify(body).includes(promptText));
        yield* say("![Fine](ok.html)");
        expect(carries(0)).toStrictEqual([true]);
        yield* daemon.stop;
        yield* promise(() =>
          writeFile(`${home.home}/user/pico.toml`, '[plugins."@usepico/html"]\nenabled = false\n'),
        );
        yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        yield* script("pico/loop/send", {
          session: s1,
          id: inputId(),
          text: saying("![Off](ok.html)"),
        });
        yield* settled(
          script("pico/transcript/read", { session: s1, limit: 1000 }),
          (read) => JSON.stringify(read).split('"kind":"run-end"').length - 1 >= 2,
        );
        expect(carries(1)).toStrictEqual([false]);
        const read = (yield* script("pico/transcript/read", { session: s1, limit: 1000 })) as {
          readonly entries: ReadonlyArray<{
            readonly kind: string;
            readonly data: { readonly embeds?: ReadonlyArray<unknown> };
          }>;
        };
        const results = read.entries.filter(({ kind }) => kind === "model-result");
        expect(results.map(({ data }) => data.embeds?.length ?? 0)).toStrictEqual([1, 0]);
        const window = yield* launch(home.home);
        for (const name of ["Fine", "Off"])
          yield* promise(() =>
            replies(window)
              .filter({ hasText: name })
              .getByRole("link", { name })
              .waitFor({ timeout: 30_000 }),
          );
        expect(yield* promise(() => window.page.locator("iframe").count())).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens at its end when the last message is a page that gets its height later, and keeps the text being read still when the pages around it get theirs",
    () =>
      Effect.gen(function* () {
        const { home, project, say } = yield* session();
        yield* promise(() => writeFile(`${project}/last.html`, late(600, 1500)));
        yield* promise(() => writeFile(`${project}/above.html`, growable));
        yield* promise(() => writeFile(`${project}/below.html`, growable));
        const filler = (n: number) =>
          `Filler ${n}\n\n${Array.from({ length: 12 }, (_, i) => `Line ${i}`).join("\n\n")}`;
        yield* say("Above\n\n![Above](above.html)");
        for (const n of [1, 2]) yield* say(filler(n));
        yield* say("Reader line");
        for (const n of [3, 4]) yield* say(filler(n));
        yield* say("Below\n\n![Below](below.html)");
        yield* say(filler(5));
        yield* say("Last\n\n![Last](last.html)");
        const window = yield* launch(home.home);
        const scroller = window.page.locator(
          `section[aria-label="Session ${s1}"] [aria-label="Conversation"]`,
        );
        const heightOf = (title: string) =>
          promise(() =>
            window.page
              .locator(`iframe[title="${title}"]:not([inert])`)
              .evaluate((frame) => frame.getBoundingClientRect().height),
          );
        yield* settled(heightOf("Last"), (height) => height >= 600, "20 seconds");
        // A column-reverse scroller counts its scrollTop from the end, so 0 is the end.
        expect(
          yield* promise(() => scroller.evaluate((el) => Math.abs(el.scrollTop))),
        ).toBeLessThan(1);

        const grow = (title: string) =>
          promise(() =>
            window.page
              .locator(`iframe[title="${title}"]:not([inert])`)
              .contentFrame()
              .locator("#pad")
              .evaluate((pad) => {
                pad.style.height = "500px";
              }),
          );
        // A page in a row that is far from the view has not reported its height yet, since the browser skips
        // the row. Showing each page once lets it report, and the text being read is brought back after.
        for (const title of ["Above", "Below"]) {
          yield* promise(() =>
            window.page
              .getByTestId("conversation-ui/row")
              .filter({ has: window.page.locator(`iframe[title="${title}"]:not([inert])`) })
              .scrollIntoViewIfNeeded(),
          );
          yield* settled(heightOf(title), (height) => height < 300, "20 seconds");
        }
        const reading = replies(window)
          .filter({ hasText: "Reader line" })
          .getByText("Reader line", { exact: true });
        yield* promise(() => reading.scrollIntoViewIfNeeded());
        const offset = () => reading.evaluate((el) => el.getBoundingClientRect().top);
        const before = yield* promise(offset);
        expect(yield* heightOf("Above")).toBeLessThan(300);
        expect(yield* heightOf("Below")).toBeLessThan(300);
        yield* grow("Above");
        yield* settled(heightOf("Above"), (height) => height >= 500, "20 seconds");
        expect(Math.abs((yield* promise(offset)) - before)).toBeLessThan(1);
        yield* grow("Below");
        yield* settled(heightOf("Below"), (height) => height >= 500, "20 seconds");
        const afterAll = yield* promise(offset);
        expect(Math.abs(afterAll - before)).toBeLessThan(1);
      }).pipe(Effect.scoped),
    300_000,
  );
});
