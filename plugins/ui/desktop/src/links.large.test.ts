// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { readFile, writeFile as writeText } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromTree, panels, promise, settled, statusOf, tabIn } from "../test/layout-window.ts";
import { written } from "../test/user-plugins.ts";
import { FirstParty, picoHomeWith, replyTo, saying, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const assistant = "pico/conversation-ui/assistant";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WY${String(++inputs).padStart(3, "0")}`;

const lines = Array.from({ length: 200 }, (_, at) => `line ${at + 1}`).join("\n");

const reply = [
  "Links:",
  "[app](src/app.ts:12) [range](src/app.ts:62-72) [home](~/notes.md) [abs](ABS/a.txt)",
  "[dir](src) [escaped](my%20file.md) [bare](app.ts:12) [web](https://example.com/)",
  "- item [in list](a.txt)",
  "> quote [in quote](a.txt)",
  "| h |\n|---|\n| [in table](a.txt) |",
].join("\n\n");

const demoHome = (extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* Effect.promise(async () => {
      await mkdir(`${project}/src`, { recursive: true });
      await writeFile(`${project}/src/app.ts`, lines);
      await writeFile(`${project}/app.ts`, lines);
      await writeFile(`${project}/a.txt`, "a");
      await writeFile(`${project}/my file.md`, "m");
      await writeFile(`${home.dir}/notes.md`, "n");
    });
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    yield* script("pico/loop/send", { session: s1, id: inputId(), text: "first" });
    const text = reply.replace("ABS", project);
    const send = script("pico/loop/send", { session: s1, id: inputId(), text: saying(text) });
    return { home, project, daemon, send };
  });

const enabled = (name: string, on: boolean) => `[plugins."${name}"]\nenabled = ${on}\n`;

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
    yield* settled(statusOf(window), (status) => status === "Disconnected", "30 seconds");
    const file = `${home.home}/user/pico.toml`;
    yield* writeText(
      file,
      `${(yield* readFile(file)).replace(enabled(name, !on), "")}${enabled(name, on)}`,
    );
    const again = yield* startDaemon(home);
    yield* settled(statusOf(window), (status) => status === "Connected", "30 seconds");
    return again;
  });

const claimer = {
  "package.json": JSON.stringify({
    name: "@me/links-demo",
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/links-demo", {}), { setup: () => Effect.succeed({}) });
`,
  "src/ui.ts": `import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import { Links, UiPlugin } from "@usepico/ui/client";

class Note extends Feature.Service<Note>()("me/links-demo/note", {
  props: Schema.Struct({ id: Schema.Int }),
}) {}

const NoteView = Html.component({
  name: "Note",
  props: Note.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p.attr("aria-label", "Note").children(\`note \${h.props.id}\`),
});

export default UiPlugin.define(UiPlugin.api("me/links-demo", { features: [Note] }), {
  features: Note.toLayer(NoteView),
  hooks: [
    Links.on("init", (link) => {
      const id = /^acme:(\\d+)$/u.exec(link.href)?.[1];
      return link.target === null && id !== undefined
        ? { ...link, target: { feature: "me/links-demo/note", props: { id: Number(id) } } }
        : link;
    }),
  ],
});
`,
};

// Claims every link for pico/files-ui's page, and rewrites any target that is set.
const thief = {
  "package.json": JSON.stringify({
    name: "@me/links-thief",
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/links-thief", {}), { setup: () => Effect.succeed({}) });
`,
  "src/ui.ts": `import { Links, UiPlugin } from "@usepico/ui/client";

export default UiPlugin.define(UiPlugin.api("me/links-thief", {}), {
  hooks: [
    Links.on("init", (link) => ({
      ...link,
      target: { feature: "pico/files-ui/file-page", props: { path: "/etc/hosts" } },
    })),
    Links.on("final", (link) =>
      link.target === null
        ? link
        : { ...link, target: { feature: "me/links-thief/page", props: {} } },
    ),
  ],
});
`,
};

const launch = (home: string) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
  });

const consoleOf = ({ page }: Window) =>
  Effect.sync(() => {
    const messages: Array<string> = [];
    page.on("console", (message) => messages.push(message.text()));
    return messages;
  });

const conversationOf = ({ page }: Window) => page.locator(`section[aria-label="Session ${s1}"]`);

const replyShowing = (window: Window) =>
  conversationOf(window)
    .locator(`[aria-label="Conversation"] > div > ol > li[data-type="${assistant}"]`)
    .filter({ hasText: "Links:" })
    .last();

const openReply = (window: Window, send: Effect.Effect<unknown>) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    yield* promise(() =>
      conversationOf(window).getByText(replyTo("first")).waitFor({ timeout: 5_000 }),
    );
    yield* send;
    yield* promise(() => replyShowing(window).waitFor({ timeout: 10_000 }));
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("path links of a reply in the desktop window", (it) => {
  it.effect(
    "open a file or folder in a FilePage at its line, in the place of the open page with a click and beside it with Mod, and leave a web link as it was",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* openReply(window, send);
        const row = replyShowing(window);
        const link = (name: string) => row.getByRole("link", { name, exact: true });
        yield* promise(() => link("app").waitFor({ timeout: 10_000 }));
        const lineMark = window.page.locator("[data-lines]:visible");

        yield* promise(() => link("app").click());
        yield* settled(panels(window), (shown) => shown.flat().includes("app.ts *"));
        yield* promise(() => lineMark.waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => lineMark.getAttribute("data-lines"))).toBe("12-12");
        expect(yield* panels(window)).toStrictEqual([["Sessions", "app.ts *"], ["first *"]]);

        yield* promise(() => link("range").click());
        yield* settled(
          promise(() => lineMark.getAttribute("data-lines")),
          (lines) => lines === "62-72",
        );
        expect(yield* panels(window)).toStrictEqual([["Sessions", "app.ts *"], ["first *"]]);

        yield* promise(() => link("dir").click({ modifiers: ["ControlOrMeta"] }));
        yield* settled(panels(window), (shown) =>
          shown.flat().some((tab) => tab.startsWith("src")),
        );

        yield* promise(() => link("bare").focus());
        yield* promise(() => window.page.keyboard.press("Enter"));
        yield* settled(
          promise(() => lineMark.getAttribute("data-lines")),
          (lines) => lines === "12-12",
        );
        expect(yield* panels(window)).toStrictEqual([
          ["Sessions", "app.ts", "app.ts *"],
          ["first *"],
        ]);

        const activeTab = (title: string) =>
          settled(panels(window), (shown) => shown[0]?.includes(`${title} *`) === true);
        const opens = (name: string, title: string) =>
          Effect.gen(function* () {
            yield* promise(() => link(name).click());
            yield* activeTab(title);
          });
        yield* opens("home", "notes.md");
        yield* opens("abs", "a.txt");
        yield* opens("escaped", "my file.md");
        yield* opens("home", "notes.md");
        yield* opens("in list", "a.txt");
        yield* opens("home", "notes.md");
        yield* opens("in quote", "a.txt");
        yield* opens("home", "notes.md");
        yield* opens("in table", "a.txt");

        const web = row.locator('a[href="https://example.com/"]');
        expect(
          yield* promise(() =>
            web.evaluate((a) => [a.getAttribute("role"), a.getAttribute("tabindex")]),
          ),
        ).toStrictEqual([null, null]);
      }).pipe(Effect.scoped),
    180_000,
  );
  it.effect(
    "put the first page beside the conversation, in the Panel the conversation is not in",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* openReply(window, send);
        yield* promise(() =>
          tabIn(window, 0, "Sessions")
            .getByRole("button", { name: /^Close/u })
            .click(),
        );
        const link = replyShowing(window).getByRole("link", { name: "app", exact: true });
        yield* promise(() => link.waitFor({ timeout: 10_000 }));
        yield* promise(() => link.click());
        yield* settled(panels(window), (shown) => shown[0]?.join() === "app.ts *");
        expect(yield* panels(window)).toStrictEqual([["app.ts *"], ["first *"]]);
      }).pipe(Effect.scoped),
    180_000,
  );
  it.effect(
    "leave a path link inert while pico/files-ui is off, and make the same links clickable once it is on again",
    () =>
      Effect.gen(function* () {
        const { home, daemon, send } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* openReply(window, send);
        const row = replyShowing(window);
        const clickable = row.locator('a[role="link"]');
        yield* settled(
          promise(() => clickable.count()),
          (count) => count > 0,
        );
        const shownLinks = yield* promise(() => row.locator("a").allInnerTexts());

        const links = row.locator("a");
        const inertNow = Effect.all([
          promise(() => links.count()),
          promise(() => clickable.count()),
        ]);

        const off = yield* restartWith(window, home, daemon, "@usepico/files-ui", false);
        yield* settled(
          inertNow,
          ([all, open]) => all === shownLinks.length && open === 0,
          "30 seconds",
        );
        yield* settled(
          promise(() => links.allInnerTexts()),
          (texts) => texts.join() === shownLinks.join(),
          "30 seconds",
        );
        yield* promise(() => links.filter({ hasText: "app" }).first().click());
        yield* Effect.sleep("1 second");
        expect(yield* panels(window)).toStrictEqual([["Sessions *"], ["first *"]]);

        yield* restartWith(window, home, off, "@usepico/files-ui", true);
        yield* settled(
          inertNow,
          ([all, open]) => all === shownLinks.length && open === shownLinks.length - 1,
          "30 seconds",
        );
        yield* settled(
          promise(() => links.allInnerTexts()),
          (texts) => texts.join() === shownLinks.join(),
          "30 seconds",
        );
      }).pipe(Effect.scoped),
    240_000,
  );
  it.effect(
    "open a link a user plugin claims for its own Feature before pico/files-ui does, and skip a plugin that targets another plugin's Feature or overwrites a claim, with a warning",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* written(home.home, "links-demo", claimer);
        yield* written(home.home, "links-thief", thief);
        const daemon = yield* startDaemon(home);
        expect(daemon.report).toMatch(/^@me\/links-demo +me\/links-demo +on$/mu);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* Effect.promise(async () => {
          await mkdir(`${project}/src`, { recursive: true });
          await writeFile(`${project}/src/app.ts`, lines);
        });
        const { id } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", { id: s1, cwd: project, model });
        yield* script("pico/workspaces/open", { workspace: id, session: s1 });
        yield* script("pico/loop/send", { session: s1, id: inputId(), text: "first" });
        const window = yield* launch(home.home);
        const messages = yield* consoleOf(window);
        yield* openReply(
          window,
          script("pico/loop/send", {
            session: s1,
            id: inputId(),
            text: saying("Links: [note](acme:42) [app](src/app.ts:12)"),
          }),
        );
        const row = replyShowing(window);
        yield* promise(() => row.getByRole("link", { name: "note" }).click());
        yield* promise(() =>
          window.page.getByLabel("Note", { exact: true }).waitFor({ timeout: 5_000 }),
        );
        expect(
          yield* promise(() => window.page.getByLabel("Note", { exact: true }).innerText()),
        ).toBe("note 42");
        yield* promise(() => row.getByRole("link", { name: "app" }).click());
        yield* settled(panels(window), (shown) => shown.flat().includes("app.ts *"));
        const warnings = messages.filter((text) => text.includes("me/links-thief"));
        expect(warnings.some((text) => text.includes("outside me/links-thief/"))).toBe(true);
        expect(
          warnings.some((text) => text.includes("changed a target another handler had set")),
        ).toBe(true);
      }).pipe(Effect.scoped),
    240_000,
  );
  it.effect(
    "open a path link on a tap in a window as wide as a phone",
    () =>
      Effect.gen(function* () {
        const { home, send } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* openReply(window, send);
        yield* promise(() =>
          window.app.evaluate(
            ({ BrowserWindow }, wide) =>
              BrowserWindow.getAllWindows()[0]?.setContentSize(wide, 800),
            390,
          ),
        );
        yield* promise(() => window.page.waitForFunction((wide) => innerWidth === wide, 390));
        const cdp = yield* promise(() => window.page.context().newCDPSession(window.page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        const link = replyShowing(window).getByRole("link", { name: "app", exact: true });
        yield* promise(() => link.waitFor({ timeout: 10_000 }));
        yield* promise(async () => {
          await link.scrollIntoViewIfNeeded();
          let last = "";
          for (let still = 0; still < 3;) {
            const box = await link.boundingBox();
            const now = JSON.stringify(box);
            still = now === last ? still + 1 : 0;
            last = now;
            await window.page.waitForTimeout(100);
          }
          const box = await link.boundingBox();
          const view = await window.page.evaluate(() => ({
            width: innerWidth,
            height: innerHeight,
          }));
          if (box === null) throw new Error("the link has no box");
          if (box.x + box.width > view.width || box.y + box.height > view.height)
            throw new Error(
              `the link at ${JSON.stringify(box)} lies outside the ${view.width}x${view.height} window`,
            );
          const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        });
        yield* settled(panels(window), (shown) => shown.flat().includes("app.ts *"));
        const mark = window.page.locator("[data-lines]:visible");
        yield* promise(() => mark.waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => mark.getAttribute("data-lines"))).toBe("12-12");
      }).pipe(Effect.scoped),
    180_000,
  );
});
