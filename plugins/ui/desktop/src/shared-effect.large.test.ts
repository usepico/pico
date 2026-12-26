import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { naming } from "@acme/naming";
import { tempDir } from "@usepico/kernel/testing";
import { ui } from "@usepico/ui";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { BuiltApp, BuiltTestApp, envWith, openApp } from "../test/electron.ts";
import {
  click,
  effectOf,
  launch,
  openFromMenu,
  panel,
  panels,
  promise,
  settled,
  shownIn,
  texts,
} from "../test/layout-window.ts";
import { changeUi, FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { uiBuiltFrom } from "../test/plugins.ts";

const open = (home: string, userData: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    return window;
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a plugin on the window's copy of effect", (it) => {
  it.effect(
    "opens the browser's file picker with HtmlFiles.pick and shows the file the user chose",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith('[plugins."@acme/picker-ui"]\nenabled = true\n');
        yield* startDaemon(home);
        const window = yield* open(home.home, yield* tempDir);
        yield* openFromMenu(window, 0, "acme/picker-ui/picker");
        const tab = yield* shownIn(window, 0);
        yield* promise(async () => {
          const [chooser] = await Promise.all([
            window.page.waitForEvent("filechooser", { timeout: 5_000 }),
            tab.getByRole("button", { name: "Choose a file" }).click(),
          ]);
          await chooser.setFiles({
            name: "shelf.png",
            mimeType: "image/png",
            buffer: Buffer.from("a shelf"),
          });
          await tab.getByText("Chosen: shelf.png").waitFor({ timeout: 5_000 });
        });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "fails alone when it uses what that copy lacks: one that imports a missing module or name does not load, and the menu names it and gives the browser's reason, one that calls a missing member while drawing shows that in its tab, and the other plugins work",
    () =>
      Effect.gen(function* () {
        const plugins = ["picker-ui", "swatch-a-ui", "swatch-b-ui"];
        const home = yield* picoHomeWith(
          plugins.map((name) => `[plugins."@acme/${name}"]\nenabled = true\n`).join(""),
        );
        yield* changeUi(
          home.home,
          "@acme/swatch-a-ui",
          (code) => `import "effect/NotThere";\n${code}`,
        );
        yield* changeUi(
          home.home,
          "@acme/swatch-b-ui",
          (code) => `import { notThere } from "effect/Array";\n${code}`,
        );
        yield* changeUi(
          home.home,
          "@acme/picker-ui",
          (code) =>
            `import * as Lacking from "effect/Array";\n${code.replace('"Choose a file"', "Lacking.notThere()")}`,
        );
        yield* startDaemon(home);
        yield* (yield* scriptOn(home.home))("pico/workspaces/create", {
          name: "demo",
          projects: [home.dir],
        });
        const window = yield* open(home.home, yield* tempDir);
        yield* openFromMenu(window, 0, "acme/picker-ui/picker");
        const broken = yield* shownIn(window, 0);
        yield* promise(() =>
          broken
            .getByText(
              /^acme\/picker-ui\/picker failed: TypeError: Lacking\.notThere is not a function/u,
            )
            .waitFor({ timeout: 5_000 }),
        );
        yield* openFromMenu(window, 0, "pico/workspaces-ui/tree");
        const tree = yield* shownIn(window, 0);
        yield* promise(() => tree.getByText("demo").waitFor({ timeout: 5_000 }));

        yield* click(panel(window, 0), "Open a tab");
        const problems = yield* texts(window.page.locator(".pico-menu-problem"));
        expect(problems.toSorted()).toStrictEqual([
          expect.stringMatching(
            /^the ui module of acme\/swatch-a-ui failed to load: TypeError: .*effect\/NotThere/u,
          ),
          expect.stringMatching(
            /^the ui module of acme\/swatch-b-ui failed to load: SyntaxError: .*effect\/Array.*notThere/u,
          ),
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shares a page that runs no inline script but its import map, and no script from another origin",
    () =>
      Effect.gen(function* () {
        const elsewhere = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              hostname: "127.0.0.1",
              port: 0,
              fetch: () =>
                new Response("globalThis.ran = true;", {
                  headers: { "content-type": "text/javascript" },
                }),
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        const { home } = yield* picoHome;
        const { page } = yield* open(home, yield* tempDir);
        const refusals = yield* promise(() =>
          page.evaluate(async (src) => {
            const refusal = (script: Partial<HTMLScriptElement>) =>
              new Promise<string>((resolve) => {
                document.addEventListener(
                  "securitypolicyviolation",
                  ({ effectiveDirective, blockedURI }) =>
                    resolve(`${effectiveDirective} ${blockedURI}`),
                  { once: true },
                );
                document.head.append(Object.assign(document.createElement("script"), script));
              });
            return [
              await refusal({ textContent: "globalThis.ran = true;" }),
              await refusal({ src }),
              "ran" in globalThis,
            ];
          }, elsewhere.url.href),
        );
        expect(refusals).toStrictEqual([
          "script-src-elem inline",
          `script-src-elem ${elsewhere.url.href}`,
          false,
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );
});

// A ui module that shows text in a tab and keeps the functions of effect it got on the page.
const importing = (plugin: string, imports: string) => `
${imports}
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Component from "effect/ui/html/Html";
import { UiPlugin } from "@usepico/ui/client";

(globalThis.got ??= {})["${plugin}"] = got;

const Shown = Feature.Service()("${plugin}/shown", { props: Schema.Struct({}) });
const View = Component.component({
  name: "Shown",
  props: Shown.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({ init: () => ({}), update: ($) => $.model, view: (h) => h.p("${plugin} works") });

export default UiPlugin.define(UiPlugin.api("${plugin}", { features: [Shown] }), {
  features: Shown.toLayer(View),
  tabs: [Shown],
});
`;

layer(BuiltTestApp.layer, {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the ways a plugin imports effect", (it) => {
  it.effect(
    "each give it the functions the window itself runs on: from the root barrel, from an area's barrel and as a namespace",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const root = yield* uiBuiltFrom(
          importing(
            "acme/todo",
            'import { Effect } from "effect";\nconst got = { succeed: Effect.succeed };',
          ),
        );
        const namespace = yield* uiBuiltFrom(
          importing(
            "acme/notes",
            'import * as Effect from "effect/Effect";\nconst got = { succeed: Effect.succeed };',
          ),
        );
        const area = yield* uiBuiltFrom(
          importing(
            "acme/bad",
            'import { Html } from "effect/ui/html";\nconst got = { component: Html.component };',
          ),
        );
        yield* startServer(home, serverDir, [
          { name: "@usepico/ui", definition: ui },
          naming("todo", root),
          naming("notes", namespace),
          naming("bad", area),
        ]);
        const window = yield* launch(home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        for (const plugin of ["acme/todo", "acme/notes", "acme/bad"]) {
          yield* openFromMenu(window, 0, `${plugin}/shown`);
          const tab = yield* shownIn(window, 0);
          yield* promise(() => tab.getByText(`${plugin} works`).waitFor({ timeout: 5_000 }));
        }
        expect(yield* effectOf(window)).toStrictEqual({
          "acme/todo": { succeed: true },
          "acme/notes": { succeed: true },
          "acme/bad": { component: true },
        });
      }).pipe(Effect.scoped),
    120_000,
  );
});
