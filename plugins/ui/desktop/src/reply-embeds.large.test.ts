import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, saying, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const model = { provider: "anthropic", model: "claude-fable-5" };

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

// The first paragraph of the reply, each of its children as a picture's alt text, a table's rows, a
// link's text or plain text, read again for up to 10 seconds until it is expected, since a view
// draws a link until its Feature has loaded.
const shownIn = ({ page }: Window, expected: ReadonlyArray<unknown>) =>
  promise(async () => {
    const reply = page
      .getByTestId("conversation-ui/row")
      .and(page.locator('[data-type="pico/conversation-ui/assistant"]'))
      .locator('[aria-label="Agent"]');
    await reply.locator("p").waitFor({ timeout: 10_000 });
    const read = () =>
      reply.evaluate((agent) => {
        const part = (node: Node): unknown => {
          if (!(node instanceof Element)) return node.textContent;
          const table = node.querySelector('[role="table"]');
          if (table !== null)
            return {
              table: [...table.querySelectorAll('[role="row"]')].map((row) =>
                [...row.querySelectorAll('[role="cell"]')].map(({ textContent }) => textContent),
              ),
            };
          const img = node.querySelector("img");
          if (img !== null) return { image: img.alt };
          return node.tagName === "A" || node.querySelector("a") !== null
            ? { link: node.textContent }
            : node.textContent;
        };
        return [...(agent.querySelector("p")?.childNodes ?? [])].map(part);
      });
    let waited = 0;
    let shown = await read();
    while (JSON.stringify(shown) !== JSON.stringify(expected) && waited < 10_000) {
      await page.waitForTimeout(200);
      waited += 200;
      shown = await read();
    }
    return shown;
  });

type StoredEntry = {
  readonly kind: string;
  readonly data: {
    readonly embeds: ReadonlyArray<{ readonly path: string; readonly type: string }>;
  };
};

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

const toml = (enabled: boolean, other = "") =>
  `[plugins."@acme/csv-ui"]\nenabled = ${enabled}\n${other}`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the embeds of a reply in the desktop window", (it) => {
  it.effect(
    "show the view of a user plugin's embed type in place, show the alt text when its data does not decode, and show a link for each embed whose UI plugin is off, also pico/images-ui's",
    () =>
      Effect.gen(function* () {
        const { requested, web } = yield* recordingServer;
        const home = yield* picoHomeWith(toml(true));
        const daemon = yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        const project = `${home.dir}/demo`;
        yield* makeDirectory(project);
        yield* promise(() => Bun.write(`${project}/data.csv`, "name,qty\nbolts,40\nnuts,12\n"));
        yield* promise(() => Bun.write(`${project}/broken.csv`, "x"));
        yield* Effect.flatMap(drawn(quarters(40, 40)), (png) =>
          promise(() => Bun.write(`${project}/shot.png`, png)),
        );
        const { id } = (yield* script("pico/workspaces/create", {
          name: "demo",
          projects: [project],
        })) as { readonly id: string };
        yield* script("pico/loop/create", { id: s1, cwd: project, model });
        yield* script("pico/workspaces/open", { workspace: id, session: s1 });
        const said = `Look ![shot](shot.png) then ![stock](data.csv) and ![odd](broken.csv), see [live](data.csv) and [file](shot.png) and ![web](${web}/a.png)`;
        yield* script("pico/loop/send", {
          session: s1,
          id: "01KDVDNAZ9GMVY4WD7SY5WV001",
          text: saying(said),
        });
        const entries = script("pico/transcript/read", { session: s1, limit: 1000 });
        yield* settled(entries, (read) => JSON.stringify(read).includes('"kind":"run-end"'));

        const stored = ((yield* entries) as { entries: ReadonlyArray<StoredEntry> }).entries.find(
          ({ kind }) => kind === "model-result",
        )?.data;
        expect(stored).not.toHaveProperty("images");
        expect(stored?.embeds.map((embed) => [embed.path, embed.type]).toSorted()).toStrictEqual([
          ["broken.csv", "acme/csv-ui/table"],
          ["data.csv", "acme/csv-ui/table"],
          [`${web}/a.png`, "acme/csv-ui/table"],
          ["shot.png", "pico/images-ui/image"],
        ]);

        yield* Effect.scoped(
          Effect.gen(function* () {
            const expected = [
              "Look ",
              { image: "shot" },
              " then ",
              {
                table: [
                  ["name", "qty"],
                  ["bolts", "40"],
                  ["nuts", "12"],
                ],
              },
              " and ",
              "odd",
              ", see ",
              { link: "live" },
              " and ",
              { link: "file" },
              " and ",
              { table: [["web"]] },
            ];
            expect(yield* shownIn(yield* launch(home.home), expected)).toStrictEqual(expected);
            expect(requested).toStrictEqual([]);
          }),
        );

        yield* daemon.stop;
        yield* promise(() =>
          Bun.write(
            `${home.home}/user/pico.toml`,
            toml(false, '[plugins."@usepico/images-ui"]\nenabled = false\n'),
          ),
        );
        yield* startDaemon(home);
        const links = [
          "Look ",
          { link: "shot" },
          " then ",
          { link: "stock" },
          " and ",
          { link: "odd" },
          ", see ",
          { link: "live" },
          " and ",
          { link: "file" },
          " and ",
          { link: "web" },
        ];
        expect(yield* shownIn(yield* launch(home.home), links)).toStrictEqual(links);
        expect(requested).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
