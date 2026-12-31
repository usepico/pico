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
  page.locator(`section[aria-label="Session ${s1}"] li[data-type="${assistant}"]`);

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
        const first = () => replies(window).first();
        yield* promise(() => first().getByText("After").waitFor({ timeout: 20_000 }));
        const page = frameOf(window, "Tides");
        yield* promise(() => page.locator("h1").waitFor({ timeout: 20_000 }));
        expect(yield* promise(() => page.locator("h1").innerText())).toBe("Harbor tides");
        const order = yield* promise(() =>
          first().evaluate((li) => {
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
        const inReply = (n: number) =>
          replies(again).nth(n).frameLocator('iframe[title="Tides"]:not([inert])');
        yield* promise(() =>
          inReply(0).getByRole("heading", { name: "Harbor tides" }).waitFor({ timeout: 30_000 }),
        );
        yield* promise(() =>
          inReply(1).getByRole("heading", { name: "Changed" }).waitFor({ timeout: 30_000 }),
        );

        yield* promise(() =>
          replies(again).first().getByRole("button", { name: "Open Tides" }).click(),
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
        yield* say(
          [
            "![Missing](none.html)",
            "![Folder](x.html)",
            "![Big](big.html)",
            "![Web](https://example.com/x.html)",
            "[Live](ok.html)",
            "![Fine](ok.html)",
            "![Spaced](a%20b.html)",
            "Tail",
          ].join(" "),
        );
        const stored = (yield* entries).find(({ kind }) => kind === "model-result")?.data.embeds;
        expect(stored?.map(({ path }) => path)).toStrictEqual(["ok.html", "a%20b.html"]);
        const window = yield* launch(home.home);
        const reply = replies(window).first();
        yield* promise(() => reply.getByText("Tail").waitFor({ timeout: 20_000 }));
        yield* promise(() =>
          frameOf(window, "Fine")
            .getByRole("heading", { name: "Fine" })
            .waitFor({ timeout: 20_000 }),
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
            .first()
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
    "gives the model no prompt text and shows ![]() of a page as a link while pico/html is off",
    () =>
      Effect.gen(function* () {
        const { home, daemon, project, say } = yield* session();
        yield* promise(() => writeFile(`${project}/ok.html`, tides("Fine")));
        yield* say("![Fine](ok.html)");
        yield* daemon.stop;
        yield* promise(() =>
          writeFile(`${home.home}/user/pico.toml`, '[plugins."@usepico/html"]\nenabled = false\n'),
        );
        yield* startDaemon(home);
        const window = yield* launch(home.home);
        yield* promise(() =>
          replies(window).first().getByRole("link", { name: "Fine" }).waitFor({ timeout: 30_000 }),
        );
        expect(yield* promise(() => window.page.locator("iframe").count())).toBe(0);
      }).pipe(Effect.scoped),
    300_000,
  );
});
