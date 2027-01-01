import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import { certificate, drawn, plain, quarters, secureSite } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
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
    yield* openFromTree(window, s1);
    return window;
  });

// The replies the window shows once they hold count pictures: for each picture its alt text, the
// color at its top left, and whether it is inside the element that holds it; the text of the first
// paragraph; the links; and whether the conversation and each table scroll sideways.
const shownWith = ({ page }: Window, count: number) =>
  promise(async () => {
    const pictures = page
      .getByTestId("conversation-ui/row")
      .and(page.locator('[data-type="pico/conversation-ui/assistant"]'))
      .locator("img")
      .filter({ visible: true });
    for (let waited = 0; (await pictures.count()) < count; waited += 100) {
      if (waited >= 10_000) throw new Error(`fewer than ${count} pictures are shown`);
      await page.waitForTimeout(100);
    }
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
        first: [
          ...([...(agent?.querySelectorAll("p") ?? [])].find((p) =>
            p.textContent?.startsWith("Here: "),
          )?.childNodes ?? []),
        ].map(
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
    "show between the words, in a list item and side by side in a table, where neither it nor a table in a task item with a short label scrolls, also after the file is overwritten or gone and pico and the window start again, while an http image that answers 404 stays a link that pico requested once",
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

        expect(requested).toStrictEqual(["/a.png"]);
        yield* HttpClient.get(`${web}/a.png`).pipe(
          Effect.provide(FetchHttpClient.layer),
          Effect.orDie,
        );
        expect(requested).toStrictEqual(["/a.png", "/a.png"]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "show a picture of an https address between the words, also after the server serves another picture or is gone and pico and the window start again, while pages, errors, vectors, huge bodies and hosts that do not resolve stay links",
    () =>
      Effect.gen(function* () {
        const cut = Promise.withResolvers<void>();
        const jpeg = yield* drawn(quarters(40, 40), "jpeg");
        const served = { picture: Uint8Array.from(jpeg) };
        const jpegHead = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0]);
        const site = yield* secureSite({
          "/lamp.jpg": () =>
            new Response(served.picture, { headers: { "content-type": "image/jpeg" } }),
          "/page.jpg": () =>
            new Response("<html>no picture</html>", { headers: { "content-type": "text/html" } }),
          "/vector.svg": () =>
            new Response("<svg xmlns='http://www.w3.org/2000/svg'/>", {
              headers: { "content-type": "image/svg+xml" },
            }),
          "/huge.jpg": ({ signal }) => {
            signal.addEventListener("abort", () => cut.resolve());
            let first = true;
            return new Response(
              new ReadableStream({
                pull: (controller) => {
                  controller.enqueue(first ? jpegHead : new Uint8Array(1024 * 1024));
                  first = false;
                },
              }),
              { headers: { "content-type": "image/jpeg" } },
            );
          },
        });
        const home = yield* picoHomeWith();
        const withCertificate = { ...home, env: { ...home.env, NODE_EXTRA_CA_CERTS: certificate } };
        const daemon = yield* startDaemon(withCertificate);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        const { id } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", { id: s1, cwd: project, model });
        yield* script("pico/workspaces/open", { workspace: id, session: s1 });
        const said = [
          `Here: ![lamp](${site.at}/lamp.jpg) done`,
          `![gone](${site.at}/missing.jpg) ![page](${site.at}/page.jpg) ![vector](${site.at}/vector.svg)`,
          `![huge](${site.at}/huge.jpg) ![nohost](https://pico-test.invalid/x.jpg)`,
        ].join(" ");
        yield* script("pico/loop/send", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WD7SY5WV001",
          text: saying(said),
        });
        const entries = script("pico/transcript/read", { session: s1, limit: 1000 });
        yield* settled(entries, (read) => JSON.stringify(read).includes('"kind":"run-end"'));
        yield* promise(() => cut.promise);

        const stored = (
          (yield* entries) as {
            entries: ReadonlyArray<{
              kind: string;
              data: { embeds: ReadonlyArray<{ path: string; type: string }> };
            }>;
          }
        ).entries.find(({ kind }) => kind === "model-result")?.data;
        expect(stored?.embeds.map(({ path, type }) => [path, type])).toStrictEqual([
          [`${site.at}/lamp.jpg`, "pico/images-ui/image"],
        ]);
        const lampRequests = () => site.seen.filter(({ path }) => path === "/lamp.jpg").length;
        expect(lampRequests()).toBe(1);

        const links = ["gone", "page", "vector", "huge", "nohost"];
        const showsLamp = (shown: Effect.Success<ReturnType<typeof shownWith>>) => {
          const [lamp, ...others] = shown.pictures;
          const [red = 0, green = 255, blue = 255] = (lamp?.color ?? "").split(" ").map(Number);
          expect(others).toStrictEqual([]);
          expect([lamp?.alt, lamp?.fits, red > 240, green < 15, blue < 15]).toStrictEqual([
            "lamp",
            true,
            true,
            true,
            true,
          ]);
          expect(shown.first.slice(0, 3)).toStrictEqual(["Here: ", "lamp", " done "]);
          expect(shown.links).toStrictEqual(links);
        };
        yield* Effect.scoped(
          Effect.gen(function* () {
            showsLamp(yield* shownWith(yield* launch(home.home), 1));
          }),
        );

        served.picture = Uint8Array.from(yield* drawn(plain(40, 40), "jpeg"));
        yield* daemon.stop;
        const second = yield* startDaemon(withCertificate);
        showsLamp(yield* shownWith(yield* launch(home.home), 1));
        expect(lampRequests()).toBe(1);

        yield* second.stop;
        yield* site.stop;
        yield* startDaemon(withCertificate);
        showsLamp(yield* shownWith(yield* launch(home.home), 1));
      }).pipe(Effect.scoped),
    180_000,
  );
});
