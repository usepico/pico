import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { Theme } from "@usepico/ui/client";
import { readFile, writeFile } from "@usepico/ui-page/testing";
import { makeDirectory } from "../test/daemon.ts";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromMenu, panels, promise, settled, texts } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, saying, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const tree = "pico/workspaces-ui/tree";
const assistant = "pico/conversation-ui/assistant";
const defaults = Theme.defaults;

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WY${String(++inputs).padStart(3, "0")}`;

const plan =
  "# Plan\n\n- a\n- b\n\n| x | y |\n|---|--:|\n| 1 | 2 |\n\n```ts\nconst n: number = 1\n```";

const fences = [
  "Here:",
  "```tree\n- src\n  - a.ts\n  - b.ts\n```",
  "- inside a list\n\n  ```tree\n  - lib\n    - c.ts\n  ```",
  "```klingon\n- d.ts\n```",
].join("\n\n");

const diagrams = [
  "```mermaid\nflowchart TD\n  A[Start] --> B[Done]\n```",
  "```mermaid\nsequenceDiagram\n  Alice->>Bob: Hi\n```",
].join("\n\n");

const enabled = (name: string, on: boolean) => `[plugins."${name}"]\nenabled = ${on}\n`;

// A home whose workspace demo holds s1, with one message the model answered, and pico.toml's extra
// tables.
const demoHome = (extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* makeDirectory(project);
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    yield* script("pico/loop/send", { session: s1, id: inputId(), text: "first" });
    const send = (text: string) =>
      script("pico/loop/send", { session: s1, id: inputId(), text: saying(text) });
    return { home, daemon, send };
  });

const launch = (home: string) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
  });

// Playwright emulates a light appearance until told not to, which would hide the system's.
const appearance = ({ app, page }: Window, scheme: "light" | "dark") =>
  promise(async () => {
    await page.emulateMedia({ colorScheme: null });
    await app.evaluate(({ nativeTheme }, source) => {
      nativeTheme.themeSource = source;
    }, scheme);
  });

// How getComputedStyle answers a color given as #rrggbb.
const rgbOf = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;

const consoleOf = ({ page }: Window) =>
  Effect.sync(() => {
    const messages: Array<string> = [];
    page.on("console", (message) => messages.push(message.text()));
    return messages;
  });

const conversationOf = ({ page }: Window) => page.locator(`section[aria-label="Session ${s1}"]`);

// The reply of s1's conversation that shows text, the last one when several do.
const replyShowing = (window: Window, text: string) =>
  conversationOf(window)
    .locator(`[aria-label="Conversation"] > ol > li[data-type="${assistant}"]`)
    .filter({ hasText: text })
    .last();

// Opens the tree from the + menu and s1's conversation beside it.
const openS1 = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromMenu(window, 0, tree);
    const nav = window.page.locator('nav[aria-label="Sessions"]');
    yield* promise(() => nav.getByRole("button", { name: s1 }).click());
    yield* promise(() =>
      conversationOf(window).getByText(replyTo("first")).waitFor({ timeout: 5_000 }),
    );
  });

// The notices the + menu shows above its Features.
const menuNotices = (window: Window) =>
  Effect.gen(function* () {
    yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).first().click());
    yield* promise(() => window.page.getByRole("menuitem", { name: tree }).waitFor());
    const notices = yield* texts(window.page.locator(".pico-menu-notice"));
    yield* promise(() => window.page.keyboard.press("Escape"));
    return notices;
  });

const statusOf = ({ page }: Window) =>
  promise(() => page.locator("#root").getByRole("status").innerText());

// Stops pico, turns the plugin on or off in pico.toml and starts pico again, with the window open.
const restartWith = (
  window: Window,
  home: Effect.Success<ReturnType<typeof picoHomeWith>>,
  daemon: { readonly stop: Effect.Effect<void> },
  name: string,
  on: boolean,
) =>
  Effect.gen(function* () {
    yield* daemon.stop;
    yield* settled(statusOf(window), (status) => status === "Disconnected");
    const file = `${home.home}/user/pico.toml`;
    yield* writeFile(file, `${yield* readFile(file)}${enabled(name, on)}`);
    const again = yield* startDaemon(home);
    yield* settled(statusOf(window), (status) => status === "Connected");
    return again;
  });

const shown = (window: Window, text: string, selector: string) =>
  promise(() => replyShowing(window, text).locator(selector).first().waitFor({ timeout: 5_000 }));

const computedIn = (window: Window, text: string, selector: string, property: string) =>
  promise(() =>
    replyShowing(window, text)
      .locator(selector)
      .first()
      .evaluate((element, name) => getComputedStyle(element).getPropertyValue(name), property),
  );

const keywordColor = (window: Window, text: string) =>
  promise(() =>
    replyShowing(window, text)
      .locator("pre code span", { hasText: /^const\s*$/u })
      .first()
      .evaluate((span) => getComputedStyle(span).color),
  );

const windowCount = ({ app }: Window) =>
  promise(() => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().length));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("pico/markdown-ui in the desktop window", (it) => {
  it.effect(
    "draws a reply's heading, list, table in its columns' alignment and ts code block with no # or | of its markdown left, and colors const with --syntax-keyword in the light and then the dark appearance",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* appearance(window, "light");
        yield* openS1(window);
        yield* send(plan);
        const reply = replyShowing(window, "Plan");
        yield* promise(() => reply.locator("pre code span").first().waitFor({ timeout: 5_000 }));
        yield* settled(
          promise(() => reply.locator("ul > li").allInnerTexts()),
          (items) => items.length === 2,
        );

        expect(yield* promise(() => reply.locator("h1").innerText())).toBe("Plan");
        expect(yield* promise(() => reply.locator("ul > li").allInnerTexts())).toStrictEqual([
          "a",
          "b",
        ]);
        expect(
          yield* promise(() =>
            reply
              .locator("table tr")
              .evaluateAll((rows) =>
                rows.map((row) => [...row.children].map((cell) => cell.textContent)),
              ),
          ),
        ).toStrictEqual([
          ["x", "y"],
          ["1", "2"],
        ]);
        expect(
          yield* promise(() =>
            reply
              .locator("table tr")
              .evaluateAll((rows) =>
                rows.map((row) =>
                  [...row.children].map((cell) => getComputedStyle(cell).textAlign),
                ),
              ),
          ),
        ).toStrictEqual([
          ["left", "right"],
          ["left", "right"],
        ]);
        expect(yield* promise(() => reply.locator("pre code").innerText())).toBe(
          "const n: number = 1",
        );
        const shown = yield* promise(() => reply.innerText());
        expect(shown).not.toContain("#");
        expect(shown).not.toContain("|");

        expect(yield* keywordColor(window, "Plan")).toBe(
          rgbOf(defaults["syntax-keyword"]?.light ?? ""),
        );
        yield* appearance(window, "dark");
        yield* settled(
          keywordColor(window, "Plan"),
          (color) => color === rgbOf(defaults["syntax-keyword"]?.dark ?? ""),
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "draws a tree fence as a tree whose branch collapses on a click, also inside a list item, leaves a list in another fence a code block, and draws the tree fences as code blocks once pico/tree-ui is off and pico restarts",
    () =>
      Effect.gen(function* () {
        const { home, daemon, send } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* openS1(window);
        yield* send(fences);
        const reply = replyShowing(window, "Here:");
        yield* shown(window, "Here:", '[aria-label="Tree"] >> nth=1');
        const trees = reply.locator('[aria-label="Tree"]');
        expect(yield* promise(() => trees.allInnerTexts())).toStrictEqual([
          "src\na.ts\nb.ts",
          "lib\nc.ts",
        ]);
        expect(yield* promise(() => reply.locator("pre").allInnerTexts())).toStrictEqual([
          "- d.ts",
        ]);
        const src = trees.first().getByRole("button", { name: "src" });
        expect(yield* promise(() => src.getAttribute("aria-expanded"))).toBe("true");
        yield* promise(() => src.click());
        yield* settled(
          promise(() => trees.first().innerText()),
          (text) => text === "src",
        );
        expect(yield* promise(() => src.getAttribute("aria-expanded"))).toBe("false");
        yield* promise(() => src.click());
        yield* settled(
          promise(() => trees.first().innerText()),
          (text) => text === "src\na.ts\nb.ts",
        );

        yield* restartWith(window, home, daemon, "@usepico/tree-ui", false);
        yield* settled(
          promise(() => reply.locator("pre code").count()),
          (count) => count === 3,
        );
        expect(yield* promise(() => reply.locator("pre code").allInnerTexts())).toStrictEqual([
          "- src\n  - a.ts\n  - b.ts",
          "- lib\n  - c.ts",
          "- d.ts",
        ]);
        expect(yield* promise(() => trees.count())).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows replies as plain text while pico/markdown-ui is off, with pico/tree-ui and pico/mermaid-ui off as they require it and the tree, the conversation and sending still working",
    () =>
      Effect.gen(function* () {
        const { home, daemon, send } = yield* demoHome(enabled("@usepico/markdown-ui", false));
        expect(daemon.report.split("\n")).toEqual(
          expect.arrayContaining([
            expect.stringMatching(/^@usepico\/markdown-ui .* off +disabled in pico\.toml$/u),
            expect.stringMatching(/^@usepico\/tree-ui .* off .*pico\/markdown-ui/u),
            expect.stringMatching(/^@usepico\/mermaid-ui .* off .*pico\/markdown-ui/u),
            expect.stringMatching(/^@usepico\/conversation-ui +pico\/conversation-ui +on$/u),
          ]),
        );
        const window = yield* launch(home.home);
        yield* openS1(window);
        yield* send(plan);
        const reply = replyShowing(window, "# Plan");
        yield* promise(() => reply.waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => reply.locator("p").innerText())).toBe(plan);
        expect(yield* promise(() => reply.locator("h1, table, pre").count())).toBe(0);

        const field = conversationOf(window).getByRole("textbox", { name: "Message" });
        yield* promise(() => field.fill("hello"));
        yield* promise(() => field.press("Enter"));
        yield* promise(() =>
          conversationOf(window).getByText(replyTo("hello")).waitFor({ timeout: 5_000 }),
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "skips the blocks hook handlers of acme/squatter-md-ui and acme/broken-md-ui with a warning naming each, draws the rest of the reply, and leaves out the code block view acme/squatter-md-ui provides outside its name, saying so in the + menu",
    () =>
      Effect.gen(function* () {
        const toml = [
          enabled("@acme/squatter-md-ui", true),
          enabled("@acme/broken-md-ui", true),
        ].join("");
        const { home, send } = yield* demoHome(toml);
        const window = yield* launch(home.home);
        const messages = yield* consoleOf(window);
        yield* openS1(window);
        yield* send(plan);
        const reply = replyShowing(window, "Plan");
        yield* shown(window, "Plan", "pre code span");
        yield* shown(window, "Plan", "ul > li");
        expect(yield* promise(() => reply.locator("h1").allInnerTexts())).toStrictEqual(["Plan"]);
        expect(yield* promise(() => reply.locator("table tr").count())).toBe(2);
        expect(yield* promise(() => reply.innerText())).not.toContain("not from the model");
        expect(yield* promise(() => reply.locator("pre code").innerText())).toBe(
          "const n: number = 1",
        );
        expect(yield* promise(() => window.page.getByText("Stolen code").count())).toBe(0);
        expect(yield* menuNotices(window)).toStrictEqual([
          "acme/squatter-md-ui provides pico/markdown-ui/code/block-view, which is outside acme/squatter-md-ui/, so the window leaves it out; to replace another plugin's Feature, name it in replaces",
        ]);
        const warnings = (plugin: string) =>
          // Each level of the reply runs the hook, and warns, once.
          [
            ...new Set(
              messages
                .filter((message) =>
                  message.includes(`the pico/markdown-ui/blocks handler of ${plugin} failed`),
                )
                .map((message) => message.slice(message.indexOf("the pico/markdown-ui"))),
            ),
          ];
        expect(warnings("acme/squatter-md-ui")).toEqual([
          expect.stringContaining(
            "it added a block of type pico/markdown-ui/heading, which is outside acme/squatter-md-ui/",
          ),
        ]);
        expect(warnings("acme/broken-md-ui")).toEqual([
          expect.stringContaining("it threw Error: the chart index is gone"),
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows a fence of a language highlights does not know as plain mono text, and scrolls a long line of code in a task item inside its code block",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* demoHome();
        const window = yield* launch(home.home);
        const messages = yield* consoleOf(window);
        yield* openS1(window);
        yield* send("```nonsense-lang\nfoo bar = 1\n```\n\nSee below.");
        const reply = replyShowing(window, "See");
        yield* shown(window, "See", "pre code");
        expect(yield* promise(() => reply.locator("pre code").innerText())).toBe("foo bar = 1");
        expect(yield* promise(() => reply.locator("pre code span").count())).toBe(0);
        expect(yield* computedIn(window, "See", "pre", "font-family")).toBe(
          yield* promise(() =>
            window.page.evaluate(() =>
              getComputedStyle(document.documentElement).getPropertyValue("--font-mono"),
            ),
          ),
        );

        yield* send(`- [ ] Ship\n\n  \`\`\`ts\n  const long = "${"x".repeat(400)}"\n  \`\`\``);
        yield* shown(window, "Ship", "li pre code");
        const widths = yield* promise(() =>
          replyShowing(window, "Ship").evaluate((row) => {
            const pre = row.querySelector("li pre");
            return {
              rowFits: row.scrollWidth <= row.clientWidth,
              codeScrolls: pre !== null && pre.scrollWidth > pre.clientWidth,
            };
          }),
        );
        expect(widths).toStrictEqual({ rowFits: true, codeScrolls: true });
        expect(messages.filter((message) => /error/iu.test(message))).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "opens a web or mail link once in the system's app on a click, a middle click and a click with the command key, without leaving the page or opening a window; shows any other link's target and opens nothing for it; lets the page's window.open reach only a web URL; and draws links in --primary, light and dark",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* demoHome();
        const window = yield* launch(home.home);
        const dialogs: Array<string> = [];
        window.page.on("dialog", (dialog) => {
          dialogs.push(dialog.message());
          void dialog.dismiss();
        });
        yield* appearance(window, "light");
        yield* openS1(window);
        const inert = [
          "./docs/x.md",
          "src/app.ts:12",
          "file:///etc/hosts",
          "javascript:alert(1)",
          "data:text/html,hi",
        ];
        yield* send(
          [
            "Links: [docs](https://example.com/a?b=1) [mail](mailto:a@example.com)",
            ...inert.map((target, index) => `[inert${index}](${target})`),
          ].join(" "),
        );
        const reply = replyShowing(window, "Links:");
        yield* shown(window, "Links:", "a >> nth=6");
        const url = window.page.url();
        const stillHere = Effect.gen(function* () {
          expect(window.page.url()).toBe(url);
          expect(yield* windowCount(window)).toBe(1);
          expect(yield* promise(() => reply.isVisible())).toBe(true);
        });
        const openedBy = (act: Effect.Effect<void>) =>
          Effect.gen(function* () {
            yield* act;
            yield* Effect.sleep("500 millis");
            const urls = yield* window.opened;
            yield* stillHere;
            return urls;
          });

        const docs = reply.getByText("docs", { exact: true });
        for (const click of [
          () => docs.click(),
          () => docs.click({ modifiers: ["ControlOrMeta"] }),
          () => docs.click({ button: "middle" }),
        ])
          expect(yield* openedBy(promise(click))).toStrictEqual(["https://example.com/a?b=1"]);
        expect(
          yield* openedBy(promise(() => reply.getByText("mail", { exact: true }).click())),
        ).toStrictEqual(["mailto:a@example.com"]);

        const links = reply.locator("a");
        expect(
          yield* promise(() =>
            links.evaluateAll((all) =>
              all.map((link) => [
                link.textContent,
                link.getAttribute("href"),
                link.getAttribute("title"),
              ]),
            ),
          ),
        ).toStrictEqual([
          ["docs", "https://example.com/a?b=1", "https://example.com/a?b=1"],
          ["mail", "mailto:a@example.com", "mailto:a@example.com"],
          ...inert.map((target, index) => [`inert${index}`, null, target]),
        ]);
        for (const index of inert.keys()) {
          const link = reply.getByText(`inert${index}`, { exact: true });
          yield* promise(() => link.hover());
          expect(yield* promise(() => link.evaluate((each) => getComputedStyle(each).cursor))).toBe(
            "default",
          );
          expect(
            yield* openedBy(
              promise(async () => {
                await link.click();
                await link.click({ modifiers: ["ControlOrMeta"] });
                await link.click({ button: "middle" });
              }),
            ),
          ).toStrictEqual([]);
        }
        expect(yield* promise(() => docs.evaluate((each) => getComputedStyle(each).cursor))).toBe(
          "pointer",
        );
        expect(dialogs).toStrictEqual([]);

        const openFromPage = (target: string) =>
          promise(() =>
            window.page.evaluate((each) => globalThis.open(each) === null, target),
          ).pipe(Effect.asVoid);
        expect(yield* openedBy(openFromPage("file:///etc/hosts"))).toStrictEqual([]);
        expect(yield* openedBy(openFromPage("app://pico/x"))).toStrictEqual([]);
        expect(yield* openedBy(openFromPage("https://example.com/z"))).toStrictEqual([
          "https://example.com/z",
        ]);

        const primaryAndLinkColors = promise(() =>
          links.evaluateAll((all) => {
            const primary = document.createElement("span");
            primary.style.color = "var(--primary)";
            all[0]?.after(primary);
            const colors = [primary, ...all].map((each) => getComputedStyle(each).color);
            primary.remove();
            return colors;
          }),
        );
        const primaries: Array<string> = [];
        for (const scheme of ["light", "dark"] as const) {
          yield* appearance(window, scheme);
          yield* settled(primaryAndLinkColors, ([primary = "", ...colors]) => {
            const done = !primaries.includes(primary) && colors.every((color) => color === primary);
            if (done) primaries.push(primary);
            return done;
          });
        }
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "draws a flowchart and a sequence fence as SVG diagrams in the theme's colors, light and then dark without drawing them again, a broken fence as its code block and why, and both as highlighted code blocks once pico/mermaid-ui is off and pico restarts",
    () =>
      Effect.gen(function* () {
        const { home, daemon, send } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* appearance(window, "light");
        yield* openS1(window);
        yield* send(diagrams);
        const reply = replyShowing(window, "Alice");
        yield* shown(window, "Alice", '[aria-label="Diagram"] svg >> nth=1');
        expect(yield* promise(() => reply.locator('[aria-label="Diagram"] > svg').count())).toBe(2);
        expect(yield* promise(() => reply.locator("pre").count())).toBe(0);
        const svgs = reply.locator('[aria-label="Diagram"] > svg');
        const svg = svgs.first();
        // pele's colors follow the tokens with the SVG it drew first, not a new one.
        yield* promise(() =>
          svg.evaluate((element) => {
            element.setAttribute("data-drawn", "first");
          }),
        );
        // Each diagram's text, node fill and outline, and edge colors.
        const colors = promise(() =>
          svgs.evaluateAll((all) =>
            all.map((each) => {
              const style = (selector: string) => {
                const element = each.querySelector(selector);
                return element === null ? null : getComputedStyle(element);
              };
              return {
                text: getComputedStyle(each).color,
                fill: style(".pele-node rect")?.fill,
                outline: style(".pele-node rect")?.stroke,
                edge: style(".pele-edge path")?.stroke,
              };
            }),
          ),
        );
        for (const scheme of ["light", "dark"] as const) {
          yield* appearance(window, scheme);
          const token = (name: string) => rgbOf(defaults[name]?.[scheme] ?? "");
          const themed = {
            text: token("card-foreground"),
            fill: token("muted"),
            outline: token("border"),
            edge: token("muted-foreground"),
          };
          yield* settled(colors, (both) => both.length === 2 && both[1]?.fill === themed.fill);
          expect(yield* colors).toStrictEqual([themed, themed]);
        }
        expect(yield* promise(() => svg.getAttribute("data-drawn"))).toBe("first");

        yield* send("Broken:\n\n```mermaid\nflowchart TD\n  A[Start -->\n```");
        const broken = replyShowing(window, "Broken:");
        yield* shown(window, "Broken:", '[role="alert"]');
        expect(yield* promise(() => broken.getByRole("alert").innerText())).toMatch(
          /^Diagram not drawn: Parse error on line 2: /u,
        );
        expect(yield* promise(() => broken.locator("pre code").innerText())).toBe(
          "flowchart TD\n  A[Start -->",
        );
        expect(yield* promise(() => broken.locator('[class*="pele"], svg').count())).toBe(0);

        yield* restartWith(window, home, daemon, "@usepico/mermaid-ui", false);
        yield* settled(
          promise(() => reply.locator("pre code").count()),
          (count) => count === 2,
        );
        expect(yield* promise(() => reply.locator("svg").count())).toBe(0);
        // Each fence as its text and whether highlights colored some of it.
        expect(
          yield* promise(() =>
            reply
              .locator("pre code")
              .evaluateAll((codes) =>
                codes.map((code) => [code.textContent, code.querySelector("span") !== null]),
              ),
          ),
        ).toStrictEqual([
          ["flowchart TD\n  A[Start] --> B[Done]", true],
          ["sequenceDiagram\n  Alice->>Bob: Hi", true],
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "leaves no img or link in a diagram whose label holds an img tag and whose node has a click directive, and runs none of it",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* openS1(window);
        yield* promise(() =>
          window.page.evaluate(() => {
            Object.assign(globalThis, {
              alerted: 0,
              alert: () => Object.assign(globalThis, { alerted: 1 }),
            });
          }),
        );
        yield* send(
          'Hostile:\n\n```mermaid\nflowchart TD\n  A["<img src=x onerror=alert(1)>"] --> B\n  click A href "https://example.com"\n  click B call alert(1)\n```',
        );
        const reply = replyShowing(window, "Hostile:");
        yield* shown(window, "Hostile:", '[aria-label="Diagram"] svg');
        const diagram = reply.locator('[aria-label="Diagram"]');
        expect(yield* promise(() => diagram.locator("img, a, image, foreignObject").count())).toBe(
          0,
        );
        expect(
          yield* promise(() =>
            diagram.evaluate((element) =>
              [...element.querySelectorAll("*")].flatMap((each) =>
                [...each.attributes]
                  .filter(({ name }) => /^on|href$/iu.test(name))
                  .map(({ name }) => name),
              ),
            ),
          ),
        ).toStrictEqual([]);
        yield* promise(() => diagram.locator(".pele-node").first().click());
        yield* Effect.sleep("500 millis");
        expect(yield* window.opened).toStrictEqual([]);
        expect(
          yield* promise(() =>
            window.page.evaluate(() => (globalThis as unknown as { alerted: number }).alerted),
          ),
        ).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );
});
