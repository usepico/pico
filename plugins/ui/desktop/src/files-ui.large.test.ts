// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { randomBytes } from "node:crypto";
import { appendFile, mkdir, open as openFile, writeFile } from "node:fs/promises";
import { crc32, deflateSync } from "node:zlib";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import { larger, pictures } from "../test/files-ui-pictures.ts";
import {
  closeTab,
  launch,
  openFromMenu,
  panel,
  panels,
  promise,
  settled,
  showsPanels,
  tabIn,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

// A PNG of noise, a few MB, to write in place a piece at a time.
const noisy = (side: number) => {
  const chunk = (type: string, body: Uint8Array) => {
    const head = Buffer.alloc(8);
    head.writeUInt32BE(body.length, 0);
    head.write(type, 4, "latin1");
    const tail = Buffer.alloc(4);
    tail.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), body])), 0);
    return Buffer.concat([head, body, tail]);
  };
  const header = Buffer.alloc(13);
  header.writeUInt32BE(side, 0);
  header.writeUInt32BE(side, 4);
  header.set([8, 2, 0, 0, 0], 8);
  const rows = Buffer.concat(
    Array.from({ length: side }, () => Buffer.concat([Buffer.alloc(1), randomBytes(side * 3)])),
  );
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(rows, { level: 1 })),
    chunk("IEND", new Uint8Array()),
  ]);
};

const lines = Array.from({ length: 200 }, (_, at) => `line ${at + 1}`).join("\n");

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the pages of pico/files-ui in the desktop window", (it) => {
  it.effect(
    "show a text file at its lines, move through a folder in one tab and open a file in a new one, offer a plugin's viewer that follows the disk and goes back to the built-in one, and stop following in a hidden tab",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        yield* Effect.promise(async () => {
          await mkdir(`${data}/folder/sub`, { recursive: true });
          await writeFile(`${data}/big.txt`, lines);
          await writeFile(`${data}/folder/a.txt`, "a");
          await writeFile(`${data}/folder/sub/inner.txt`, "inner");
          await writeFile(`${data}/x.csv`, "a,b\n1,2\n");
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([
            { label: "Text", path: `${data}/big.txt`, line: { from: 62, to: 72 } },
            { label: "Folder", path: `${data}/folder` },
            { label: "Table", path: `${data}/x.csv` },
          ]),
        );
        const { report } = yield* startDaemon(home);
        expect(report).toMatch(/^@me\/files-demo +me\/files-demo +on$/mu);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const press = (name: string) =>
          promise(() => page.getByRole("button", { name, exact: true }).click());

        yield* press("Text");
        yield* showsPanels(window, [["me/files-demo/demo", "big.txt *"]]);
        const mark = page.locator("[data-lines]");
        yield* promise(() => mark.waitFor());
        expect(yield* promise(() => mark.getAttribute("data-lines"))).toBe("62-72");
        yield* settled(
          promise(() =>
            mark.evaluate((each) => {
              const pane = each.closest("[role=region]")?.getBoundingClientRect();
              const box = each.getBoundingClientRect();
              return pane !== undefined && box.top >= pane.top && box.bottom <= pane.bottom;
            }),
          ),
          (inView) => inView,
        );

        yield* promise(() => demo.click());
        yield* press("Folder");
        yield* showsPanels(window, [["me/files-demo/demo", "big.txt", "folder *"]]);
        const rows = page.getByRole("list", { name: "Entries" });
        yield* promise(() => rows.getByRole("button", { name: /^sub/u }).click());
        yield* showsPanels(window, [["me/files-demo/demo", "big.txt", "sub *"]]);
        yield* promise(() => rows.getByRole("button", { name: /^inner\.txt/u }).click());
        yield* showsPanels(window, [["me/files-demo/demo", "big.txt", "sub", "inner.txt *"]]);

        yield* promise(() => demo.click());
        yield* press("Table");
        yield* showsPanels(window, [
          ["me/files-demo/demo", "big.txt", "sub", "inner.txt", "x.csv *"],
        ]);
        const table = page.getByRole("table", { name: "columns" });
        yield* promise(() => table.waitFor());
        const switcher = page.getByRole("radiogroup", { name: "Shown by" });
        expect(yield* promise(() => switcher.getByRole("radio").allInnerTexts())).toStrictEqual([
          "me/files-demo",
          "pico/files-ui",
        ]);
        yield* promise(() => switcher.getByRole("radio", { name: "pico/files-ui" }).click());
        yield* promise(() =>
          page.locator('[role=region][aria-label="x.csv"][tabindex="0"]').waitFor(),
        );
        expect(yield* promise(() => table.count())).toBe(0);
        yield* promise(() => switcher.getByRole("radio", { name: "me/files-demo" }).click());

        yield* Effect.promise(() => appendFile(`${data}/x.csv`, "3,4\n"));
        yield* promise(() => table.getByRole("cell", { name: "4" }).waitFor({ timeout: 5_000 }));

        yield* closeTab(window, table);
        yield* promise(() => demo.click());
        yield* press("Table");
        yield* promise(() => table.waitFor());
        expect(
          yield* promise(() => switcher.getByRole("radio", { checked: true }).innerText()),
        ).toBe("me/files-demo");

        yield* promise(() => tabIn(window, 0, "sub").click());
        yield* Effect.promise(() => appendFile(`${data}/x.csv`, "5,6\n"));
        yield* Effect.sleep("2 seconds");
        expect(
          yield* promise(() =>
            page.locator("table[aria-label=columns]").evaluate((each) => each.textContent),
          ),
        ).toBe("ab1234");
        yield* promise(() => tabIn(window, 0, "x.csv").click());
        yield* promise(() => table.getByRole("cell", { name: "6" }).waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => panel(window, 0).count())).toBe(1);
        expect(yield* panels(window)).toHaveLength(1);
      }).pipe(Effect.scoped),
    240_000,
  );
  it.effect(
    "show pictures of every format, say a cut one cannot be shown, change a picture in place, keep an SVG's script and requests out, and offer a plugin's view of the bytes",
    () =>
      Effect.gen(function* () {
        const outside: Array<string> = [];
        const server = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              port: 0,
              fetch: (request) => {
                outside.push(new URL(request.url).pathname);
                return new Response("x");
              },
            }),
          ),
          (running) => Effect.promise(() => running.stop(true)),
        );
        const origin = `http://127.0.0.1:${server.port}`;
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        const text = (value: string) => new TextEncoder().encode(value);
        const xml =
          '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">\n<rect width="16" height="16" fill="#3a7bbd"/>\n<path d="M2 13h11l-2-4H4z" fill="#f0c878"/>\n</svg>\n';
        const trap = `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16">
<script>fetch("${origin}/script")</script>
<image href="${origin}/image.png" width="16" height="16"/>
<rect width="16" height="16" fill="#3a7bbd"/>
</svg>
`;
        const formats = ["png", "jpg", "gif", "webp", "avif", "bmp", "ico"] as const;
        const pdf = "%PDF-1.7\n1 0 obj\n<< /Type /Catalog >>\nendobj\n";
        const files: Record<string, Uint8Array> = {
          "harbor.svg": text(xml),
          "harbor16.svg": Uint8Array.from([0xff, 0xfe, ...Buffer.from(xml, "utf16le")]),
          "trap.svg": text(trap),
          "cut.svg": text(xml.slice(0, Math.floor(xml.length / 2))),
          "photo.txt": pictures.jpg,
          "swap.png": pictures.png,
          "slow.png": pictures.png,
          "BMW.txt": text("BMW is a car maker\n"),
          "BM.csv": text("BM,1\n2,3\n"),
          "harbor.pdf": text(pdf),
          "harbor.heic": Uint8Array.from([
            0,
            0,
            0,
            24,
            ...text("ftypheic"),
            0,
            0,
            0,
            0,
            ...text("mif1heic"),
          ]),
          "harbor.mp4": Uint8Array.from([
            0,
            0,
            0,
            24,
            ...text("ftypisom"),
            0,
            0,
            2,
            0,
            ...text("isomiso2"),
          ]),
          "a.bin": Uint8Array.from([7, 0, 1, 2]),
        };
        for (const format of formats) {
          files[`harbor.${format}`] = pictures[format];
          files[`cut.${format}`] = pictures[format].slice(
            0,
            Math.floor(pictures[format].length / 2),
          );
        }
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          await Promise.all(
            Object.entries(files).map(([name, bytes]) => writeFile(`${data}/${name}`, bytes)),
          );
        });
        const opening = (label: string, line?: { from: number; to: number }) => ({
          label,
          path: `${data}/${label.split(":")[0]}`,
          ...(line === undefined ? {} : { line }),
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([
            ...Object.keys(files).map((name) => opening(name)),
            opening("harbor.svg:3", { from: 3, to: 3 }),
          ]),
        );
        const daemon = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const open = (label: string) =>
          Effect.andThen(
            promise(() => demo.click()),
            promise(() => page.getByRole("button", { name: label, exact: true }).click()),
          );
        const body = (name: string) =>
          page.locator(`[role=region][aria-label="${name}"][tabindex="0"]`);
        const picture = (name: string) => page.locator(`img[alt="${name}"]`);
        const widthOf = (name: string) =>
          promise(() =>
            picture(name).evaluate((img: HTMLImageElement) =>
              img.complete ? img.naturalWidth : 0,
            ),
          );
        const said = page
          .getByRole("alert")
          .filter({ hasText: "This image cannot be shown because it contains errors." });
        yield* promise(() =>
          page.evaluate(() => {
            const live = new Set<string>();
            const make = URL.createObjectURL.bind(URL);
            const revoke = URL.revokeObjectURL.bind(URL);
            URL.createObjectURL = (blob) => {
              const url = make(blob);
              live.add(url);
              return url;
            };
            URL.revokeObjectURL = (url) => {
              live.delete(url);
              revoke(url);
            };
            Object.assign(window, { blobs: live });
          }),
        );
        const blobs = () =>
          promise(() =>
            page.evaluate(() => (window as unknown as { blobs: Set<string> }).blobs.size),
          );

        yield* open("harbor.svg");
        yield* settled(widthOf("harbor.svg"), (width) => width === 16);
        const switcher = page.getByRole("radiogroup", { name: "Shown by" });
        expect(yield* promise(() => switcher.getByRole("radio").allInnerTexts())).toStrictEqual([
          "pico/files-ui · image",
          "pico/files-ui · text",
        ]);
        yield* promise(() => switcher.getByRole("radio", { name: "pico/files-ui · text" }).click());
        yield* promise(() => body("harbor.svg").getByText("<rect", { exact: false }).waitFor());
        yield* open("harbor.svg:3");
        const mark = page.locator("[data-lines]");
        yield* promise(() => mark.waitFor());
        expect(yield* promise(() => mark.getAttribute("data-lines"))).toBe("3-3");

        const before = yield* blobs();
        yield* open("harbor16.svg");
        yield* settled(widthOf("harbor16.svg"), (width) => width === 16);
        expect(yield* promise(() => switcher.count())).toBe(0);
        yield* closeTab(window, picture("harbor16.svg"));
        yield* settled(blobs(), (live) => live === before);

        yield* open("trap.svg");
        yield* settled(widthOf("trap.svg"), (width) => width === 16);
        yield* Effect.sleep("1500 millis");
        expect(outside).toStrictEqual([]);
        expect(yield* promise(() => page.locator("svg script").count())).toBe(0);
        expect(yield* blobs()).toBe(before + 1);

        for (const format of formats) {
          yield* open(`harbor.${format}`);
          yield* settled(widthOf(`harbor.${format}`), (width) => width === 16);
          yield* closeTab(window, picture(`harbor.${format}`));
        }
        yield* open("photo.txt");
        yield* settled(widthOf("photo.txt"), (width) => width === 16);
        yield* closeTab(window, picture("photo.txt"));

        for (const format of formats) {
          yield* open(`cut.${format}`);
          yield* promise(() => said.first().waitFor());
          expect(yield* promise(() => picture(`cut.${format}`).count())).toBe(0);
          yield* closeTab(window, said.first());
        }
        yield* open("cut.svg");
        yield* promise(() => said.first().waitFor());
        expect(yield* promise(() => picture("cut.svg").count())).toBe(0);
        yield* closeTab(window, said.first());

        for (const name of ["BMW.txt", "BM.csv"]) {
          yield* open(name);
          yield* promise(() => body(name).waitFor());
          expect(yield* promise(() => picture(name).count())).toBe(0);
          yield* closeTab(window, body(name));
        }
        for (const name of ["harbor.pdf", "harbor.heic", "harbor.mp4"]) {
          yield* open(name);
          yield* promise(() => page.getByText("No plugin shows this file").last().waitFor());
          expect(yield* promise(() => picture(name).count())).toBe(0);
          yield* closeTab(window, page.getByRole("heading", { name }));
        }

        yield* open("swap.png");
        yield* settled(widthOf("swap.png"), (width) => width === 16);
        const kept = yield* blobs();
        yield* promise(() =>
          page.evaluate(() => {
            const seen: Array<number> = [];
            Object.assign(window, { seen });
            const sample = () => {
              const img = document.querySelector<HTMLImageElement>('img[alt="swap.png"]');
              seen.push(img === null ? 0 : img.naturalWidth);
              requestAnimationFrame(sample);
            };
            sample();
          }),
        );
        yield* Effect.promise(() => writeFile(`${data}/swap.png`, larger));
        yield* settled(widthOf("swap.png"), (width) => width === 24);
        yield* Effect.sleep("300 millis");
        const seen = yield* promise(() =>
          page.evaluate(() => (window as unknown as { seen: Array<number> }).seen),
        );
        expect(new Set(seen)).toStrictEqual(new Set([16, 24]));
        expect(yield* blobs()).toBe(kept);
        yield* closeTab(window, picture("swap.png"));
        yield* settled(blobs(), (live) => live === kept - 1);

        yield* open("cut.png");
        yield* promise(() => said.first().waitFor());
        yield* Effect.promise(() => writeFile(`${data}/cut.png`, pictures.png));
        yield* settled(widthOf("cut.png"), (width) => width === 16);
        yield* closeTab(window, picture("cut.png"));

        yield* open("slow.png");
        yield* settled(widthOf("slow.png"), (width) => width === 16);
        yield* promise(() =>
          page.evaluate(() => {
            const frames: Array<string> = [];
            Object.assign(window, { frames, sampling: true });
            let shown = "";
            const sample = () => {
              const img = document.querySelector<HTMLImageElement>('img[alt="slow.png"]');
              const alert = [...document.querySelectorAll('[role="alert"]')].find((each) =>
                each.textContent?.includes("contains errors"),
              );
              // Setting a new src on the img leaves it incomplete for the frames that decode the new bytes, also on main.
              const swapping = img !== null && !img.complete && img.src !== shown;
              if (img !== null && img.complete) shown = img.src;
              frames.push(
                alert !== undefined
                  ? "alert"
                  : img === null
                    ? "none"
                    : img.complete && img.naturalWidth > 0
                      ? "picture"
                      : swapping
                        ? "swapping"
                        : "none",
              );
              if ((window as unknown as { sampling: boolean }).sampling)
                requestAnimationFrame(sample);
            };
            sample();
          }),
        );
        const whole = noisy(1000);
        const file = yield* Effect.promise(() => openFile(`${data}/slow.png`, "w"));
        const step = Math.ceil(whole.length / 10);
        for (let at = 0; at < whole.length; at += step) {
          yield* Effect.promise(() => file.write(whole.subarray(at, at + step)));
          yield* Effect.sleep("200 millis");
        }
        yield* Effect.promise(() => file.close());
        yield* settled(widthOf("slow.png"), (width) => width === 1000);
        const frames = yield* promise(() =>
          page.evaluate(() => {
            (window as unknown as { sampling: boolean }).sampling = false;
            return (window as unknown as { frames: Array<string> }).frames;
          }),
        );
        expect(frames.filter((frame) => frame !== "picture" && frame !== "swapping")).toStrictEqual(
          [],
        );
        expect(frames.join(" ").match(/swapping(?: swapping)*/gu)?.length ?? 0).toBeLessThanOrEqual(
          1,
        );
        yield* closeTab(window, picture("slow.png"));

        yield* open("a.bin");
        const size = page.getByLabel("size");
        yield* promise(() => size.getByText("4 bytes, first 7").waitFor());
        yield* Effect.promise(() => appendFile(`${data}/a.bin`, Uint8Array.of(9)));
        yield* promise(() => size.getByText("5 bytes, first 7").waitFor({ timeout: 5_000 }));
        yield* Effect.promise(() => writeFile(`${data}/a.bin`, Uint8Array.of(3, 3)));
        yield* promise(() => size.getByText("2 bytes, first 3").waitFor({ timeout: 5_000 }));

        yield* closeTab(window, size);

        const away = page.getByText("Available when connected to pico");
        let running = daemon;
        // The bytes of a file viewed before show with a line that says pico is not connected, and the line
        // goes when pico is back.
        const notConnected = page.locator("[role=status]:visible", {
          hasText: /^pico is not connected\. This is the copy/u,
        });
        for (const [label, shown] of [
          ["harbor.png", () => picture("harbor.png")],
          ["a.bin", () => size.getByText("2 bytes, first 3")],
        ] as const) {
          yield* running.stop;
          yield* open(label);
          yield* promise(() => shown().waitFor({ timeout: 30_000 }));
          yield* promise(() => notConnected.first().waitFor({ timeout: 30_000 }));
          expect(yield* promise(() => away.count())).toBe(0);
          running = yield* startDaemon(home);
          yield* promise(() =>
            page.waitForFunction(
              () =>
                ![...document.querySelectorAll("[role=status]")].some((each) =>
                  (each.textContent ?? "").startsWith("pico is not connected. This is the copy"),
                ),
              undefined,
              { timeout: 30_000 },
            ),
          );
          expect(yield* promise(() => shown().count())).toBe(1);
        }
        yield* running.stop;
      }).pipe(Effect.scoped),
    300_000,
  );
});
