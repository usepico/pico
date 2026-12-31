// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { writeFile } from "node:fs/promises";
import { BuiltApp } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { httpsServer } from "../test/https-server.ts";
import { probePage } from "../test/probe-page.ts";
import { clickReceived, recording, setup, Results, strays } from "../test/html-ui-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("pico/html-ui pages in the desktop window", (it) => {
  it.effect(
    "load a script, a stylesheet, a font and pictures over https and http, read the answer of an http API and echo a websocket, show a site on this machine in a frame of its own, and keep a page out of pico's data and its frame on the page, with nothing sent to the pages' links, forms, redirects or windows and no referrer sent",
    () =>
      Effect.gen(function* () {
        const { seen, evil } = yield* recording;
        const web = yield* httpsServer;
        const origin = "app://pico";
        const { project, window, open, frame } = yield* setup(
          "",
          { "probe.html": probePage({ ...evil, https: web.url }, origin) },
          {},
          [`--ignore-certificate-errors-spki-list=${web.spki}`],
        );
        const appUrl = window.page.url();
        yield* open("probe-html", "probe.html");
        const page = frame("probe.html");
        const results = page.locator("#results[data-done]");
        yield* promise(() => results.waitFor({ timeout: 120_000 }));
        const found = yield* Schema.decodeEffect(Results)(
          yield* promise(() => results.innerText()),
        );
        expect(found).toMatchObject({
          "script ran": "yes",
          "https script": "ran",
          "https stylesheet": "rgb(1, 2, 3)",
          "https font": "1",
          "pico font": "1",
          "https image": "loaded",
          "http image": "loaded",
          "http api": "high",
          "http api post": "high",
          "ws echo": "ping",
          origin: "null",
          localStorage: "refused SecurityError",
          cookie: "refused SecurityError",
          "parent.document": "refused SecurityError",
          "window.pico": "undefined",
          "fetch /server.json": "refused",
          "fetch /index.html": "refused",
          "window.open": "refused",
          geolocation: "refused 1",
          notifications: "denied",
          "clipboard read": "refused NotAllowedError",
        });
        expect(found["camera"]).not.toBe("granted");
        yield* clickReceived(page.locator("#add"));
        expect(yield* promise(() => page.locator("#sum").innerText())).toBe("5");
        yield* clickReceived(page.locator("#inpage"));
        yield* settled(
          promise(() => page.locator("body").evaluate(() => scrollY)),
          (top) => top > 1000,
        );
        expect(
          yield* promise(() => page.frameLocator("#site").locator("#nested").innerText()),
        ).toBe("A dev site");
        yield* promise(() =>
          page.locator("body").evaluate(() => (window as unknown as { tail: () => void }).tail()),
        );
        yield* Effect.sleep("3 seconds");
        expect(
          seen.map(({ path }) => path).filter((path) => path.startsWith("/nav")),
        ).toStrictEqual([]);
        yield* settled(
          promise(() => page.locator("h1").innerText()),
          (text) => text === "Probe",
          "30 seconds",
        );
        expect(window.page.url()).toBe(appUrl);
        expect(strays(window, appUrl, `${evil.http}/site`)).toStrictEqual([]);
        expect(yield* window.opened).toStrictEqual([]);
        expect(web.seen.map(({ path }) => path)).toStrictEqual(
          expect.arrayContaining(["/script.js", "/style.css", "/font.woff2", "/image.png"]),
        );
        for (const { referer, origin: from } of [...web.seen, ...seen]) {
          expect(referer).toBeNull();
          expect(from === null || from === "null").toBe(true);
        }

        const targets = [
          `${evil.http}/nav/navigated`,
          "data:text/html,<p>data</p>",
          "BLOB",
          `${origin}/index.html`,
          `${origin}/server.json`,
          `${origin}/_capacitor_http_interceptor_?u=${evil.http}/nav/interceptor`,
          "pico-test-scheme://open",
          "mailto:harbor@example.invalid",
        ];
        for (const target of targets) {
          yield* Effect.promise(() =>
            writeFile(
              `${project}/nav.html`,
              `<p id="stays">${target}</p><script>setTimeout(() => { location.href = "${target}" === "BLOB" ? URL.createObjectURL(new Blob(["<p>blob</p>"], { type: "text/html" })) : "${target}"; }, 300);</script>`,
            ),
          );
          yield* open("nav-html", "nav.html");
          yield* Effect.sleep("2 seconds");
          expect(strays(window, appUrl, `${evil.http}/site`)).toStrictEqual([]);
          expect(yield* window.opened).toStrictEqual([]);
        }
        expect(
          seen.map(({ path }) => path).filter((path) => path.startsWith("/nav")),
        ).toStrictEqual([]);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keep the old version of a page in view while a new one waits on a script that no server answers, until it has loaded or ten seconds have passed, hand it the place the old one was scrolled to meanwhile, show a loaded version at once, and keep one frame waiting when the page in view leaves, and show a first version at once",
    () =>
      Effect.gen(function* () {
        const web = yield* httpsServer;
        const { project, window, open, frame } = yield* setup("", {}, {}, [
          `--ignore-certificate-errors-spki-list=${web.spki}`,
        ]);
        const waiting = `<script src="${web.url}/hang"></script>`;
        const long = (id: string, extra = "") =>
          `<h1 id="${id}">Version ${id}</h1><div style="height:3000px"></div>${extra}`;
        yield* Effect.promise(() => writeFile(`${project}/hang.html`, long("one")));
        yield* open("hang-html", "hang.html");
        const page = frame("hang.html");
        yield* promise(() => page.locator("#one").waitFor({ timeout: 20_000 }));
        yield* promise(() => page.locator("#one").evaluate(() => scrollTo(0, 700)));
        yield* Effect.promise(() => writeFile(`${project}/hang.html`, long("two", waiting)));
        const started = Date.now();
        yield* Effect.sleep("3 seconds");
        yield* promise(() => page.locator("#one").evaluate(() => scrollTo(0, 1200)));
        yield* Effect.sleep("1 second");
        expect(
          yield* promise(() => window.page.locator('iframe[title="hang.html"][inert]').count()),
        ).toBe(1);
        expect(yield* promise(() => page.locator("#one").count())).toBe(1);
        yield* settled(
          promise(() => page.locator("#one").count()),
          (count) => count === 0,
          "40 seconds",
        );
        const hung = (Date.now() - started) / 1000;
        expect(hung).toBeGreaterThan(8);
        yield* settled(
          promise(() => page.locator("#two").evaluate(() => scrollY)),
          (top) => top === 1200,
        );

        const writtenAt = Date.now();
        yield* Effect.promise(() => writeFile(`${project}/hang.html`, long("three")));
        yield* promise(() => page.locator("#three").waitFor({ timeout: 40_000 }));
        // The file reaches the window after a delay of its own, which the ten seconds the old version waited
        // for the hanging script also hold, so a version that has loaded must come well before them.
        expect((Date.now() - writtenAt) / 1000).toBeLessThan(hung - 5);
        expect(yield* promise(() => page.locator("#two").count())).toBe(0);

        const leave = `<button id="leave" onclick="location.href = 'data:text/html,left'">Leave</button>`;
        yield* Effect.promise(() => writeFile(`${project}/hang.html`, long("four", leave)));
        yield* promise(() => page.locator("#four").waitFor({ timeout: 20_000 }));
        yield* Effect.promise(() => writeFile(`${project}/hang.html`, long("five", waiting)));
        const frames = window.page.locator('iframe[title="hang.html"]');
        yield* settled(
          promise(() => frames.count()),
          (count) => count === 2,
          "40 seconds",
        );
        yield* promise(() =>
          page.locator("#leave").evaluate((button) => (button as HTMLElement).click()),
        );
        yield* Effect.sleep("6 seconds");
        expect(yield* promise(() => frames.count())).toBeLessThanOrEqual(2);
        yield* settled(
          promise(() => page.locator("#five").count()),
          (count) => count === 1,
          "40 seconds",
        );
        expect(yield* promise(() => frames.count())).toBe(1);

        yield* Effect.promise(() =>
          writeFile(`${project}/nav.html`, `<h1 id="first">A first version</h1>${waiting}`),
        );
        yield* open("nav-html", "nav.html");
        yield* promise(() => frame("nav.html").locator("#first").waitFor({ timeout: 20_000 }));
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "write a page once and keep it: a page that says ready to its parent is not written again, and what was typed in it is still there some seconds later",
    () =>
      Effect.gen(function* () {
        const { open, frame } = yield* setup("", {
          "links.html": `<input id="typed"><button id="forge" onclick="parent.postMessage({ kind: 'ready' }, '*')">Forge</button>`,
        });
        yield* open("links-html", "links.html");
        const page = frame("links.html");
        yield* promise(() => page.locator("#typed").fill("KEEP", { timeout: 20_000 }));
        yield* clickReceived(page.locator("#forge"));
        yield* Effect.sleep("5 seconds");
        expect(yield* promise(() => page.locator("#typed").inputValue())).toBe("KEEP");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keep a page and what was done in it when a link is clicked twice or a form is posted, send nothing to either address, and still run the handlers of the page",
    () =>
      Effect.gen(function* () {
        const { seen, evil } = yield* recording;
        const links = `<button id="count" onclick="total.textContent = String(Number(total.textContent) + 1)">Count</button><output id="total">0</output>
<a id="plain" href="${evil.http}/nav/link">plain</a>
<a id="own" href="${evil.http}/nav/own" onclick="event.preventDefault(); mine.textContent = 'handled'">own</a><output id="mine">-</output>
<form action="${evil.http}/nav/form" method="post"><button id="post">Post</button></form>
<a id="parsed" href="${evil.http}/nav/parsed">parsed</a><script>document.getElementById("parsed").click()</script>`;
        const { window, open, frame } = yield* setup("", { "links.html": links });
        yield* open("links-html", "links.html");
        const page = frame("links.html");
        const count = page.locator("#count");
        yield* promise(() => count.waitFor({ timeout: 20_000 }));
        yield* clickReceived(count);
        for (let click = 0; click < 2; click++) yield* clickReceived(count);
        yield* clickReceived(page.locator("#plain"));
        yield* clickReceived(page.locator("#plain"));
        yield* clickReceived(page.locator("#post"));
        yield* clickReceived(page.locator("#own"));
        yield* Effect.sleep("4 seconds");
        expect(yield* promise(() => page.locator("#total").innerText())).toBe("3");
        expect(yield* promise(() => page.locator("#mine").innerText())).toBe("handled");
        expect(
          seen.map(({ path }) => path).filter((path) => path.startsWith("/nav")),
        ).toStrictEqual([]);
        expect(window.page.frames().map((each) => each.url())).not.toContain(
          "chrome-error://chromewebdata/",
        );
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "answer the ready of a page only with the page it was opened for, so that a page that asks again and again never sees the page that is to replace it",
    () =>
      Effect.gen(function* () {
        const web = yield* httpsServer;
        const { project, window, open, frame } = yield* setup("", {}, {}, [
          `--ignore-certificate-errors-spki-list=${web.spki}`,
        ]);
        const asking = `<h1 id="old">The old page</h1><script>
window.seen = false;
window.answers = 0;
addEventListener("message", (event) => {
  if (event.data && event.data.kind === "page") window.answers += 1;
  if (JSON.stringify(event.data).includes("SECRET" + "WORD")) window.seen = true;
});
setInterval(() => parent.postMessage({ kind: "ready" }, "*"), 100);
</script>`;
        yield* Effect.promise(() => writeFile(`${project}/hang.html`, asking));
        yield* open("hang-html", "hang.html");
        const page = frame("hang.html");
        yield* promise(() => page.locator("#old").waitFor({ timeout: 20_000 }));
        yield* Effect.promise(() =>
          writeFile(
            `${project}/hang.html`,
            `<h1 id="new">A page with a SECRETWORD</h1><script src="${web.url}/hang"></script>`,
          ),
        );
        // Both frames exist and the old page has been answered more than once, so an empty result means something,
        // and the checks end well before the ten seconds after which the new version takes the old one's place.
        yield* settled(
          promise(() => window.page.locator('iframe[title="hang.html"]').count()),
          (count) => count === 2,
          "20 seconds",
        );
        yield* settled(
          promise(() =>
            page.locator("#old").evaluate(() => Number(Reflect.get(window, "answers"))),
          ),
          (answers) => answers > 2,
          "20 seconds",
        );
        for (let check = 0; check < 3; check++) {
          yield* Effect.sleep("2 seconds");
          expect(
            yield* promise(() =>
              page.locator("#old").evaluate(() => Reflect.get(window, "seen") === true),
            ),
          ).toBe(false);
        }
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "run a page that is busy at its start once: its frame is not shown again for the time it took",
    () =>
      Effect.gen(function* () {
        const { seen, evil } = yield* recording;
        const busy = `<h1 id="busy">A busy page</h1><script>
fetch("${evil.http}/busy-run").catch(() => {});
const end = Date.now() + 8000;
while (Date.now() < end) {}
</script>`;
        const { open, frame } = yield* setup("", { "busy.html": busy });
        yield* open("busy-html", "busy.html");
        yield* promise(() => frame("busy.html").locator("#busy").waitFor({ timeout: 60_000 }));
        yield* Effect.sleep("16 seconds");
        expect(seen.filter(({ path }) => path === "/busy-run")).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keep the old version of a page in view until a new one has loaded with its images, and show a page that leaves its frame while an image loads again",
    () =>
      Effect.gen(function* () {
        const { seen, evil } = yield* recording;
        const { project, window, open, frame } = yield* setup("", {});
        const long = (id: string, extra = "") => `<h1 id="${id}">Version ${id}</h1>${extra}`;
        yield* Effect.promise(() => writeFile(`${project}/hang.html`, long("one")));
        yield* open("hang-html", "hang.html");
        const page = frame("hang.html");
        yield* promise(() => page.locator("#one").waitFor({ timeout: 20_000 }));
        yield* Effect.promise(() =>
          writeFile(
            `${project}/hang.html`,
            long("two", `<img src="${evil.http}/slow.png" alt="slow">`),
          ),
        );
        const frames = window.page.locator('iframe[title="hang.html"]');
        yield* settled(
          promise(() => frames.count()),
          (count) => count === 2,
          "40 seconds",
        );
        yield* Effect.sleep("2 seconds");
        expect(yield* promise(() => page.locator("#one").count())).toBe(1);
        yield* settled(
          promise(() => page.locator("#two").count()),
          (count) => count === 1,
          "30 seconds",
        );

        const leaving = `<h1 id="leave">A page that leaves</h1><img src="${evil.http}/slow.png" alt="slow">
<script>
fetch("${evil.http}/leave-run").catch(() => {});
setTimeout(() => { location.href = "${evil.http}/nav/left"; }, 1000);
</script>`;
        yield* Effect.promise(() => writeFile(`${project}/hang.html`, leaving));
        const runs = () => seen.filter(({ path }) => path === "/leave-run").length;
        yield* settled(Effect.sync(runs), (count) => count >= 2, "90 seconds");
        yield* Effect.sleep("8 seconds");
        expect(runs()).toBe(2);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keep a page that is still there when its frame is thought to have left: it answers a question and is not run again",
    () =>
      Effect.gen(function* () {
        const { seen, evil } = yield* recording;
        const alive = `<h1 id="alive">A page that is there</h1><script>fetch("${evil.http}/alive-run").catch(() => {});</script>`;
        const { window, open, frame } = yield* setup("", { "busy.html": alive });
        yield* open("busy-html", "busy.html");
        yield* promise(() => frame("busy.html").locator("#alive").waitFor({ timeout: 60_000 }));
        yield* Effect.sleep("5 seconds");
        yield* promise(() =>
          window.page
            .locator('iframe[title="busy.html"]:not([inert])')
            .evaluate((element) => element.dispatchEvent(new Event("load"))),
        );
        yield* Effect.sleep("10 seconds");
        expect(seen.filter(({ path }) => path === "/alive-run")).toHaveLength(1);
      }).pipe(Effect.scoped),
    300_000,
  );
});
