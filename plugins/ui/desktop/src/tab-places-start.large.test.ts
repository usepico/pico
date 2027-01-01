// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { createServer } from "node:http";
import { writeFile } from "node:fs/promises";
import { BuiltApp, quit } from "../test/electron.ts";
import { pixel } from "../test/https-server.ts";
import { panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { storedRows } from "../test/stored-places.ts";
import {
  frame,
  scrolledTo,
  setup,
  tabTitled,
  topOf,
  viewOf,
  wheelBy,
} from "../test/tab-places-window.ts";

const long = Array.from({ length: 600 }, (_, at) => `line ${at + 1} of the harbor log`).join("\n");

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a tab that shows a file, started again or loaded late", (it) => {
  it.effect(
    "keeps the place its reader scrolled to before the page had loaded, for a page with an image that never arrives",
    () =>
      Effect.gen(function* () {
        const { window, open, reload, project } = yield* setup;
        const sockets = new Set<{ destroy(): void }>();
        const waiting: Array<() => void> = [];
        const server = createServer((_, response) => {
          waiting.push(() => {
            response.writeHead(200, { "content-type": "image/png" });
            response.end(pixel);
          });
        });
        server.on("connection", (socket) => sockets.add(socket));
        yield* Effect.acquireRelease(
          Effect.promise(
            () => new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve)),
          ),
          () =>
            Effect.sync(() => {
              for (const socket of sockets) socket.destroy();
              server.close();
            }),
        );
        const address = server.address();
        const port = typeof address === "object" && address !== null ? address.port : 0;
        yield* Effect.promise(() =>
          writeFile(
            `${project}/slow.html`,
            `<h1>Slow page</h1><img src="http://127.0.0.1:${port}/never.png" width="10" height="10"><div style="height:3000px;background:#abc"></div><p id="end">The end of the slow page</p>`,
          ),
        );
        yield* open(window, "slow", "slow.html");
        yield* wheelBy(window, "slow.html", 900);
        yield* settled(topOf(window, "slow.html"), (top) => top > 500, "20 seconds");
        const place = yield* topOf(window, "slow.html");
        for (const answer of waiting) answer();
        const image = frame(window, "slow.html").locator("img");
        yield* promise(() =>
          image.evaluate((each) => (each as HTMLImageElement).decode().catch(() => undefined)),
        );
        yield* Effect.sleep("1 second");
        yield* reload(window);
        yield* promise(() => tabTitled(window, "slow.html").click());
        yield* promise(() => viewOf(window, "slow.html").ready());
        yield* scrolledTo(window, "slow.html", place);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "stays at the same place over three quits and starts of the app, without one row changing",
    () =>
      Effect.gen(function* () {
        const { window, open, launch, userData, project } = yield* setup;
        yield* Effect.promise(() => writeFile(`${project}/harbor.txt`, long));
        yield* open(window, "log", "harbor.txt");
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const first = yield* topOf(window, "harbor.txt");
        yield* Effect.sleep("1 second");
        let current = window;
        let stored = "";
        for (let round = 0; round < 3; round++) {
          yield* quit(current);
          const rows = JSON.stringify(yield* storedRows(userData));
          if (round === 0) stored = rows;
          expect(rows).toBe(stored);
          current = yield* launch();
          yield* settled(panels(current), (shown) => shown.length === 2);
          yield* promise(() => tabTitled(current, "harbor.txt").click());
          yield* promise(() => viewOf(current, "harbor.txt").ready());
          yield* Effect.sleep("1 second");
          const top = yield* topOf(current, "harbor.txt");
          expect(
            Math.abs(top - first),
            `round ${round}: first ${first}, now ${top}`,
          ).toBeLessThanOrEqual(1);
        }
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "returns to the place after the file was shorter during a start that did not scroll it",
    () =>
      Effect.gen(function* () {
        const { window, open, launch, project } = yield* setup;
        const path = `${project}/harbor.txt`;
        const rows = Array.from({ length: 600 }, (_, at) => `distinct row ${at + 1} line 400`).join(
          "\n",
        );
        yield* Effect.promise(() => writeFile(path, rows));
        yield* open(window, "log", "harbor.txt");
        yield* wheelBy(window, "harbor.txt", 900);
        yield* settled(topOf(window, "harbor.txt"), (top) => top > 500, "20 seconds");
        const place = yield* topOf(window, "harbor.txt");
        yield* Effect.sleep("1 second");
        yield* quit(window);
        yield* Effect.promise(() => writeFile(path, rows.split("\n").slice(0, 60).join("\n")));
        const shorter = yield* launch();
        yield* settled(panels(shorter), (shown) => shown.length === 2);
        yield* promise(() => tabTitled(shorter, "harbor.txt").click());
        yield* promise(() =>
          shorter.page
            .locator('[role=region][aria-label="harbor.txt"][tabindex="0"]')
            .getByText("distinct row 60 line 400", { exact: false })
            .waitFor({ timeout: 30_000 }),
        );
        yield* Effect.sleep("1 second");
        yield* Effect.sleep("1 second");
        yield* quit(shorter);
        yield* Effect.promise(() =>
          writeFile(
            path,
            `${rows}\n${Array.from({ length: 50 }, (_, at) => `added ${at}`).join("\n")}`,
          ),
        );
        const longer = yield* launch();
        yield* settled(panels(longer), (shown) => shown.length === 2);
        yield* promise(() => tabTitled(longer, "harbor.txt").click());
        yield* promise(() =>
          longer.page
            .locator('[role=region][aria-label="harbor.txt"][tabindex="0"]')
            .getByText("added 49", { exact: false })
            .waitFor({ timeout: 30_000 }),
        );
        yield* Effect.sleep("1 second");
        const top = yield* topOf(longer, "harbor.txt");
        expect(Math.abs(top - place), `place ${place}, now ${top}`).toBeLessThanOrEqual(2);
      }).pipe(Effect.scoped),
    400_000,
  );
});
