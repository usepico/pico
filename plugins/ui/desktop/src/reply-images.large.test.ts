import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { drawn, plain, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, saying, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };

// A web server that answers nothing and records the path of each request.
const recordingServer = Effect.acquireRelease(
  Effect.sync(() => {
    const requested: Array<string> = [];
    const server = Bun.serve({
      port: 0,
      hostname: "127.0.0.1",
      fetch: ({ url }) => {
        requested.push(new URL(url).pathname);
        return new Response(null, { status: 404 });
      },
    });
    return { server, requested, web: `http://127.0.0.1:${server.port}` };
  }),
  ({ server }) => promise(() => server.stop(true)),
);

const draw = (path: string, drawing: Parameters<typeof drawn>[0]) =>
  Effect.flatMap(drawn(drawing), (png) => promise(() => Bun.write(path, png)));

const launch = (home: string) =>
  Effect.gen(function* () {
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromMenu(window, 0, "pico/workspaces-ui/tree");
    const nav = window.page.locator('nav[aria-label="Sessions"]');
    yield* promise(() => nav.getByRole("button", { name: s1 }).click());
    return window;
  });

// The replies the window shows once they hold count pictures: for each picture its alt text, the
// color at its top left, and whether it is inside the element that holds it; the text of the first
// paragraph; the links; and whether the conversation and each table scroll sideways.
const shownWith = ({ page }: Window, count: number) =>
  promise(async () => {
    const replies = page.locator('li[data-type="pico/conversation-ui/assistant"]');
    await replies
      .locator("img")
      .nth(count - 1)
      .waitFor({ timeout: 10_000 });
    return page.locator('[aria-label="Conversation"]').evaluate(async (scroller) => {
      const agent = scroller.querySelector('[aria-label="Agent"]');
      const pictures = [];
      for (const img of agent?.querySelectorAll("img") ?? []) {
        await img.decode();
        const canvas = document.createElement("canvas");
        const context = canvas.getContext("2d");
        context?.drawImage(img, 0, 0);
        const color = [...(context?.getImageData(1, 1, 1, 1).data ?? [])].slice(0, 3).join(" ");
        const holder = img.closest("td, li, p")?.getBoundingClientRect();
        const box = img.getBoundingClientRect();
        pictures.push({
          alt: img.alt,
          color,
          fits: holder !== undefined && box.width > 0 && box.right <= holder.right + 1,
        });
      }
      return {
        pictures,
        first: [...(agent?.querySelector("p")?.childNodes ?? [])].map(
          (node) =>
            (node instanceof Element ? node.querySelector("img")?.alt : undefined) ??
            node.textContent,
        ),
        links: [...(agent?.querySelectorAll("a") ?? [])].map(({ textContent }) => textContent),
        sideways: [
          scroller,
          ...[...scroller.querySelectorAll("table")].map((table) => table.parentElement),
        ].map((box) => (box?.scrollWidth ?? 0) > (box?.clientWidth ?? 0)),
      };
    });
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the images of a reply in the desktop window", (it) => {
  it.effect(
    "show between the words, in a list item and side by side in a table, where neither it nor a table in a task item with a short label scrolls, also after the file is overwritten or gone and pico and the window start again, while a web image stays a link that nothing requests",
    () =>
      Effect.gen(function* () {
        const { web, requested } = yield* recordingServer;
        const home = yield* picoHomeWith();
        const daemon = yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const [shot, wide] = [`${project}/shot.png`, `${project}/wide shot.png`];
        yield* draw(shot, quarters(40, 40));
        yield* draw(wide, plain(1568, 400));
        const { id } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", { id: s1, cwd: project, model });
        yield* script("pico/workspaces/open", { workspace: id, session: s1 });
        const said = [
          `Here: ![shot](${shot}) done ![web](${web}/a.png)`,
          "- item ![wide](<./wide shot.png>)",
          "| before | after |\n|-|-|\n| ![cell](wide%20shot.png) | ![again](wide%20shot.png) |",
          "- [ ] Plot\n\n  | before the change | after the change |\n  |-|-|\n  | 12 | 34 |",
        ].join("\n\n");
        const input = { session: s1, id: "01KDVDNAZ9GMVY4WD7SY5WV001", text: saying(said) };
        yield* script("pico/loop/send", input);
        const entries = script("pico/transcript/read", { session: s1, limit: 1000 });
        yield* settled(entries, (read) => JSON.stringify(read).includes('"kind":"run-end"'));

        const shown = {
          pictures: [
            { alt: "shot", color: "255 0 0", fits: true },
            { alt: "wide", color: "40 90 200", fits: true },
            { alt: "cell", color: "40 90 200", fits: true },
            { alt: "again", color: "40 90 200", fits: true },
          ],
          first: ["Here: ", "shot", " done ", "web"],
          links: ["web"],
          sideways: [false, false, false],
        };
        yield* Effect.scoped(
          Effect.gen(function* () {
            expect(yield* shownWith(yield* launch(home.home), 4)).toStrictEqual(shown);
          }),
        );

        yield* daemon.stop;
        yield* draw(shot, plain(40, 40));
        yield* promise(() => Bun.file(wide).delete());
        yield* startDaemon(home);
        expect(yield* shownWith(yield* launch(home.home), 4)).toStrictEqual(shown);

        expect(requested).toStrictEqual([]);
        yield* HttpClient.get(`${web}/a.png`).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.orDie,
        );
        expect(requested).toStrictEqual(["/a.png"]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
