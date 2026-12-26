import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { openFromMenu, panels, promise, settled, shownIn } from "../test/layout-window.ts";
import { BarePage, putPage } from "../test/page.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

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

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer, BarePage.layer), {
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
    "shares a page that runs no script added inline and none from another origin",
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
        yield* putPage(home, yield* BarePage, []);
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
