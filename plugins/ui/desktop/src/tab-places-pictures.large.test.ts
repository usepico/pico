// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { createServer } from "node:http";
import { crc32, deflateSync } from "node:zlib";
import { writeFile } from "node:fs/promises";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { body, frame, setup, tabTitled, topOf, wheelBy } from "../test/tab-places-window.ts";

const chunk = (type: string, data: Buffer) => {
  const head = Buffer.alloc(4);
  head.writeUInt32BE(data.length);
  const both = Buffer.concat([Buffer.from(type), data]);
  const sum = Buffer.alloc(4);
  sum.writeUInt32BE(crc32(both) >>> 0);
  return Buffer.concat([head, both, sum]);
};
const png = (w: number, h: number) => {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr.set([8, 2, 0, 0, 0], 8);
  const raw = Buffer.alloc((w * 3 + 1) * h, 90);
  for (let y = 0; y < h; y++) raw[y * (w * 3 + 1)] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk("IHDR", ihdr),
    chunk("IDAT", deflateSync(raw)),
    chunk("IEND", Buffer.alloc(0)),
  ]);
};
const paras = (n: number) =>
  Array.from({ length: n }, (_, i) => `Paragraph ${i + 1} of the harbor notes.`);

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a file with pictures above its reader", (it) => {
  it.effect(
    "is put back at the same text after each reload, as the pictures load",
    () =>
      Effect.gen(function* () {
        const { window, open, reload, launch, project } = yield* setup;
        let current = window;
        const image = png(400, 300);
        const server = createServer((_, response) => {
          setTimeout(() => {
            response.writeHead(200, { "content-type": "image/png", "cache-control": "no-store" });
            response.end(image);
          }, 700);
        });
        yield* Effect.promise(() => new Promise<void>((r) => server.listen(0, "127.0.0.1", r)));
        const port = (server.address() as { port: number }).port;
        yield* Effect.promise(() => writeFile(`${project}/pic.png`, image));
        const all = paras(150);
        yield* Effect.promise(() =>
          writeFile(
            `${project}/notes.md`,
            `# Harbor\n\n${all.flatMap((p, i) => (i < 24 && i % 8 === 0 ? [`![p${i}](pic.png)`, p] : [p])).join("\n\n")}`,
          ),
        );
        yield* Effect.promise(() =>
          writeFile(
            `${project}/a.html`,
            `<h1>A</h1>${all.map((p, i) => `${i < 24 && i % 8 === 0 ? `<img src="http://127.0.0.1:${port}/${i}.png">` : ""}<p>${p}</p>`).join("")}<p id="end">End</p>`,
          ),
        );
        const seen = (win: Window, title: string) =>
          promise(() => {
            const look = (root: Element) => {
              const html = root === document.documentElement;
              const top = html ? 0 : root.getBoundingClientRect().top;
              const first = [...root.querySelectorAll("p")].find(
                (p) =>
                  p.getBoundingClientRect().top >= top && p.textContent?.startsWith("Paragraph"),
              );
              return {
                text: first?.textContent,
                at: (first?.getBoundingClientRect().top ?? 0) - top,
                scroll: html ? scrollY : root.scrollTop,
                height: root.scrollHeight,
              };
            };
            return title === "a.html"
              ? frame(win, title).locator("html").evaluate(look)
              : body(win, title).evaluate(look);
          });
        for (const [link, title] of [
          ["notes", "notes.md"],
          ["page-a", "a.html"],
        ] as const) {
          yield* open(current, link, title);
          yield* Effect.sleep("3 seconds");
          yield* wheelBy(current, title, 2000);
          yield* settled(topOf(current, title), (t) => t > 1900, "20 seconds");
          yield* Effect.sleep("3 seconds");
          const before = yield* seen(current, title);
          expect(before.text).toMatch(/^Paragraph/);
          for (let i = 0; i < 3; i++) {
            yield* reload(current);
            yield* promise(() => tabTitled(current, title).click());
            yield* Effect.sleep("6 seconds");
            const now = yield* seen(current, title);
            expect(now.text).toBe(before.text);
            expect(Math.abs(now.at - before.at)).toBeLessThanOrEqual(2);
          }
          yield* quit(current);
          current = yield* launch();
          yield* settled(panels(current), (shown) => shown.length === 2);
          yield* promise(() => tabTitled(current, title).click());
          yield* Effect.sleep("6 seconds");
          const restarted = yield* seen(current, title);
          expect(restarted.text).toBe(before.text);
          expect(Math.abs(restarted.at - before.at)).toBeLessThanOrEqual(2);
        }
        server.closeAllConnections();
        server.close();
        expect(1).toBe(1);
      }).pipe(Effect.scoped),
    400_000,
  );
});
