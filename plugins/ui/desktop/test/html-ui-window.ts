// @effect-diagnostics nodeBuiltinImport:off

import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { readFile, writeFile as writeText } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { openFromTree, panels, promise, settled, statusOf } from "../test/layout-window.ts";
import { written, type Files } from "../test/user-plugins.ts";
import { pixel, type Seen } from "../test/https-server.ts";
import type { Locator } from "playwright";
import { picoHomeWith, replyTo, saying, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const assistant = "pico/conversation-ui/assistant";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WY${String(++inputs).padStart(3, "0")}`;

export const demo = (title: string) => `<!doctype html>
<html lang="en" data-page="harbor">
<body class="harbor">
<h1>${title}</h1>
<p id="out">idle</p>
<button id="go">Count</button>
<svg width="220" height="60" role="img" aria-label="Tides"><rect id="bar1" width="60" height="50" fill="var(--chart-1)"/><rect id="bar2" x="80" width="60" height="30" y="20" fill="var(--chart-2)"/></svg>
<script>
const label = document.getElementById("out");
let clicks = 0;
document.getElementById("go").onclick = () => { clicks += 1; label.textContent = "clicks: " + clicks; };
</script>
</body>
</html>`;

export const tall = (height: number, extra = "") =>
  `<div style="height:${height}px;background:#abc" id="tall"></div><p>after</p>${extra}`;

const files: Readonly<Record<string, string>> = {
  "page.html": demo("Harbor tides"),
  "probe.html": "",
  "hang.html": "",
  "busy.html": "",
  "links.html": "",
  "nav.html": "",
  "themed.html": `<base href="http://127.0.0.1:1/"><style>body{color:var(--foreground);background:var(--card)} #own{--card:rgb(0,255,0);background:var(--card)}</style>
<p id="p">themed</p><div id="own">own</div><p id="chart" style="color:var(--chart-1)">chart</p><p id="added" style="color:var(--acme-glow,rgb(9,9,9))">added</p><canvas id="c" width="4" height="4"></canvas>
<script>
const context = document.getElementById("c").getContext("2d");
window.draw = () => {
  context.fillStyle = "rgb(1, 2, 3)";
  context.fillStyle = getComputedStyle(document.documentElement).getPropertyValue("--chart-1");
  const fromToken = context.fillStyle;
  context.fillStyle = getComputedStyle(document.getElementById("chart")).color;
  context.fillRect(0, 0, 4, 4);
  return [fromToken, Array.from(context.getImageData(0, 0, 1, 1).data).join()];
};
</script>`,
  "fragment.htm": "<p id=frag>Just a fragment</p>",
  "empty.html": "",
  "tall.html": tall(5000),
  "long.html": tall(3000, "<p id=end>The end</p>"),
  "vh.html": "<style>body{min-height:100vh;padding:20px}</style><p>full height</p>",
  "short.html": "<p id=short>One paragraph.</p>",
  "big.html": `<!doctype html><p id="big">big</p><!-- ${"x".repeat(2 * 1_048_576)} -->`,
  "notes.txt": "plain",
  "Upper.HTML": `<p id="upper">Upper case name</p>`,
};

// A web server on this machine that records every request: what a page loads from it, and what it must never see.
export const recording = Effect.gen(function* () {
  const seen: Array<Seen> = [];
  const site = `<!doctype html><p id="nested">A dev site</p><script>
const tried = (work) => { try { work(); return "reached"; } catch (error) { return "refused " + error.name; } };
parent.postMessage({ site: "dev", origin: String(self.origin), localStorage: tried(() => localStorage.x), cookie: tried(() => document.cookie) }, "*");
</script>`;
  const http = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: async (request, server) => {
      const { pathname } = new URL(request.url);
      seen.push({
        path: pathname,
        referer: request.headers.get("referer"),
        origin: request.headers.get("origin"),
      });
      if (server.upgrade(request)) return undefined;
      const open = {
        "access-control-allow-origin": "*",
        "access-control-allow-headers": "*",
        "access-control-allow-methods": "GET, POST",
      };
      if (request.method === "OPTIONS") return new Response(null, { status: 204, headers: open });
      switch (pathname) {
        case "/image.png":
          return new Response(pixel, { headers: { "content-type": "image/png" } });
        case "/slow.png":
          await Bun.sleep(6000);
          return new Response(pixel, { headers: { "content-type": "image/png" } });
        case "/api":
          return Response.json({ tide: "high" }, { headers: open });
        case "/site":
          return new Response(site, { headers: { "content-type": "text/html" } });
        default:
          return new Response("recorded", { headers: open });
      }
    },
    websocket: { message: (socket, message) => void socket.send(message) },
  });
  yield* Effect.addFinalizer(() => Effect.promise(() => http.stop(true)));
  const evil = { http: `http://127.0.0.1:${http.port}`, ws: `ws://127.0.0.1:${http.port}` };
  return { seen, evil };
});

const reply = `Pages: ${Object.keys(files)
  .map((name) => `[${name.split(".")[0]}-${name.split(".")[1]}](${name})`)
  .join(" ")}`;

const demoHome = (extraToml = "", plugin: Files = {}) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    yield* written(home.home, "embed", plugin);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* Effect.promise(async () => {
      await mkdir(project, { recursive: true });
      for (const [name, text] of Object.entries(files)) await writeFile(`${project}/${name}`, text);
    });
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    yield* script("pico/loop/send", { session: s1, id: inputId(), text: "first" });
    const send = script("pico/loop/send", { session: s1, id: inputId(), text: saying(reply) });
    return { home, project, daemon, send };
  });

const launch = (home: string, args: ReadonlyArray<string>, userData: string, hidden: boolean) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData,
      args: ["--home", home, ...args],
      env: envWith(yield* tempDir),
      hidden,
    });
  });

const conversationOf = ({ page }: Window) => page.locator(`section[aria-label="Session ${s1}"]`);

const replyShowing = (window: Window) =>
  conversationOf(window)
    .getByTestId("conversation-ui/row")
    .and(window.page.locator(`[data-type="${assistant}"]`))
    .filter({ hasText: "Pages:" });

export const setup = (
  toml = "",
  pages: Readonly<Record<string, string>> = {},
  plugin: Files = {},
  args: ReadonlyArray<string> = [],
  { hidden = false }: { readonly hidden?: boolean } = {},
) =>
  Effect.gen(function* () {
    const home = yield* demoHome(toml, plugin);
    yield* Effect.promise(async () => {
      for (const [name, text] of Object.entries(pages))
        await writeFile(`${home.project}/${name}`, text);
    });
    const userData = yield* tempDir;
    const window = yield* launch(home.home.home, args, userData, hidden);
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    yield* promise(() =>
      conversationOf(window).getByText(replyTo("first")).waitFor({ timeout: 5_000 }),
    );
    yield* home.send;
    yield* promise(() => replyShowing(window).waitFor({ timeout: 10_000 }));
    const link = (name: string) => replyShowing(window).getByRole("link", { name, exact: true });
    const switcher = window.page.getByRole("radiogroup", { name: "Shown by" });
    const open = (name: string, title: string) =>
      Effect.gen(function* () {
        yield* promise(() => window.page.getByRole("tab", { name: "first", exact: true }).click());
        yield* promise(() => link(name).click());
        yield* settled(panels(window), (shown) => shown[0]?.includes(`${title} *`) === true);
      });
    const frame = (title: string) =>
      window.page.frameLocator(`iframe[title="${title}"]:not([inert])`);
    return { ...home, window, link, switcher, open, frame, userData };
  });

const enabled = (name: string, on: boolean) => `[plugins."${name}"]\nenabled = ${on}\n`;

export const restartWith = (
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

// The frame the page runs in, as the browser has it, which no locator of the window reaches into.
export const Results = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

export const strays = (window: Window, appUrl: string, allowed: string) =>
  window.page
    .frames()
    .map((each) => each.url())
    .filter(
      (url) =>
        ![appUrl, "chrome-error://chromewebdata/"].includes(url) &&
        !url.endsWith("/frame.html") &&
        url !== allowed,
    );

const embedPage = (name: string, html: string) =>
  `HtmlView.render(h, { key: "${name}", props: { html: ${JSON.stringify(html)}, title: "${name}" }, fallback: () => h.span.children("missing") })`;

export const embedPlugin: Files = {
  "package.json": JSON.stringify({
    name: "@me/embed",
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/embed", {}), { setup: () => Effect.succeed({}) });
`,
  "src/ui.ts": `import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { HtmlView } from "@usepico/html-ui/api";
import { UiPlugin } from "@usepico/ui/client";

class Panel extends Feature.Service<Panel>()("me/embed/panel", { props: Schema.Struct({}) }) {}

const View = Html.component({
  name: "Embeds",
  props: Panel.props,
  model: Schema.Struct({}),
  message: UiSchema.TaggedEnum({ Nothing: {} }),
}).make({
  init: () => ({}),
  update: { Nothing: ($) => $.model },
  view: (h) =>
    h.section.attr("aria-label", "Embeds").children(
      h.p.children("Before ", ${embedPage("short", '<p id="short">One paragraph.</p>')}, " after"),
      h.p.children(${embedPage("tall", '<div id="tall" style="height:5000px;background:#abc"></div><p>bottom</p>')}),
      h.p.children(${embedPage("vh", '<style>body{min-height:100vh;padding:20px}</style><p id="vh">Full height</p>')}),
      h.p.children(${embedPage("link", '<a id="l" href="https://example.com/a?b=1#c">source</a>')}),
      h.p.children(${embedPage("grow", "<button id=\"g\" onclick=\"document.body.append(Object.assign(document.createElement('div'), { style: 'height:300px' }))\">Grow</button>")}),
    ),
});

export default UiPlugin.define(UiPlugin.api("me/embed", { features: [Panel] }), {
  features: Panel.toLayer(View),
  tabs: [Panel],
});
`,
};

// Chromium drops the mouse input of a cross-origin frame that appeared or moved in the last half second,
// which a runner that is quick enough clicks into. This clicks until the page has received a pointer
// press, so a count of clicks that a test asserts is the count of those that arrived.
export const clickReceived = (target: Locator) =>
  Effect.gen(function* () {
    const received = () =>
      promise(() =>
        target.evaluate((element) => {
          const view = element.ownerDocument.defaultView as unknown as Record<string, number>;
          return view["pointerDowns"] ?? 0;
        }),
      );
    yield* promise(() =>
      target.evaluate((element) => {
        const view = element.ownerDocument.defaultView as unknown as Record<string, number>;
        if (view["pointerDowns"] === undefined) {
          view["pointerDowns"] = 0;
          element.ownerDocument.addEventListener(
            "pointerdown",
            () => void (view["pointerDowns"] = (view["pointerDowns"] ?? 0) + 1),
            true,
          );
        }
      }),
    );
    const before = yield* received();
    for (let attempt = 0; attempt < 20; attempt++) {
      yield* promise(() => target.click());
      let arrived = false;
      for (let wait = 0; wait < 20 && !arrived; wait++) {
        arrived = (yield* received()) > before;
        if (!arrived) yield* Effect.sleep("50 millis");
      }
      if (arrived) return;
    }
    return yield* Effect.die("no click reached the page");
  });

// Presses the primary button on a link with Ctrl, or Command on macOS, as the browser gets it from a person. The
// frame is read before the press and not after it, since a read of the frame from Playwright gives it an activation
// that a real click does not leave.
export const pressWithModifier = async (
  window: Window,
  target: Locator,
  modifiers = process.platform === "darwin" ? 4 : 2,
) => {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (box === null) throw new Error("the link has no box");
  const session = await window.page.context().newCDPSession(window.page);
  try {
    const at = {
      x: box.x + 4,
      y: box.y + box.height / 2,
      modifiers,
      button: "left",
      clickCount: 1,
    } as const;
    await session.send("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      ...at,
      button: "none",
      clickCount: 0,
    });
    await session.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at });
    await session.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at });
  } finally {
    await session.detach();
  }
};

// The page of the test of links in a page: one link of each kind that the frame has to handle, and a source address.
export const linksPage = (
  source: string,
) => `<button id="count" onclick="total.textContent = String(Number(total.textContent) + 1)">Count</button><output id="total">0</output>
<style>#part:target{color:rgb(255,0,0)}</style><a id="source" href="${source}">source</a>
<a id="blank" href="https://example.com/blank" target="_blank">blank</a>
<a id="http" href="http://example.com/plain">http</a>
<a id="mail" href="mailto:harbor@example.com">mail</a>
<a id="image" href="https://example.com/image"><img alt="pic" width="20" height="20" src="data:image/gif;base64,R0lGODlhAQABAAAAACw="></a>
<a id="bold" href="https://example.com/bold"><b>bold</b></a>
<a id="enter" href="https://example.com/enter">enter</a>
<a id="mod" href="https://example.com/mod">mod</a>
<a id="spaced" href="   https://example.com/spaced">spaced</a>
<map name="m"><area id="area" shape="rect" coords="0,0,60,20" href="https://example.com/area" alt="area"></map><img usemap="#m" width="60" height="20" alt="map" src="data:image/gif;base64,R0lGODlhAQABAAAAACw=">
<svg width="120" height="30"><a id="svg" href="https://example.com/svg"><text y="20">svg</text></a></svg>
<div id="host"></div><script>host.attachShadow({ mode: "open" }).innerHTML = '<a id="shadow" href="https://example.com/shadow">shadow</a>';</script>
<svg xmlns:xlink="http://www.w3.org/1999/xlink" width="120" height="30"><a id="xlink" xlink:href="https://example.com/xlink"><text y="20">xlink</text></a></svg>
<div onclick="total.title = 'card'"><a id="stop" href="https://example.com/stop" onclick="event.stopPropagation()">stop</a></div>
<a id="change" href="https://example.com/old" onclick="this.href = 'https://example.com/new'">change</a>
<a id="gone" href="https://example.com/gone" onclick="this.remove()">gone</a>
<a id="changeMod" href="https://example.com/old-mod" onclick="this.href = 'https://example.com/new-mod'">changeMod</a>
<div onclick="event.stopPropagation()"><a id="wrapped" href="https://example.com/wrapped">wrapped</a></div>
<div id="capture"><a id="captured" href="https://example.com/captured">captured</a></div><script>capture.addEventListener("click", (event) => event.stopPropagation(), true);</script>
<a id="stopChange" href="https://example.com/old-stop" onclick="event.stopPropagation(); this.href = 'https://example.com/new-stop'">stopChange</a>
<a id="stopChangeMod" href="https://example.com/old-stop-mod" onclick="event.stopPropagation(); this.href = 'https://example.com/new-stop-mod'">stopChangeMod</a>
<a id="immediate" href="https://example.com/immediate" onclick="event.stopImmediatePropagation()">immediate</a>
<a id="immediateCancel" href="https://example.com/immediate-cancel" onclick="event.stopImmediatePropagation(); event.preventDefault()">immediateCancel</a>
<a id="microCancel" href="https://example.com/micro-cancel">microCancel</a><script>microCancel.addEventListener("click", (event) => { event.stopImmediatePropagation(); queueMicrotask(() => event.preventDefault()); });</script>
<a id="stopMicroCancel" href="https://example.com/stop-micro-cancel">stopMicroCancel</a><script>stopMicroCancel.addEventListener("click", (event) => { event.stopPropagation(); queueMicrotask(() => event.preventDefault()); });</script>
<a id="stopCancel" href="https://example.com/stop-cancel" onclick="event.stopPropagation()">stopCancel</a><script>stopCancel.addEventListener("click", (event) => event.preventDefault());</script>
<button id="nested">nested</button>
<a id="nestedCancel" href="https://example.com/nested-cancel" onclick="nested.click(); event.preventDefault()">nestedCancel</a>
<a id="nestedChange" href="https://example.com/old-nested" onclick="nested.click(); this.href = 'https://example.com/new-nested'">nestedChange</a>
<a id="nestedChangeMod" href="https://example.com/old-nested-mod" onclick="nested.click(); this.href = 'https://example.com/new-nested-mod'">nestedChangeMod</a>
<a id="nestedWindowCancel" href="https://example.com/nested-window-cancel">nestedWindowCancel</a><script>addEventListener("click", (event) => { if (event.target.id === "nestedWindowCancel") { nested.click(); event.preventDefault(); } });</script>
<a id="lateCancel" href="https://example.com/late-cancel" onclick="window.addEventListener('click', (event) => event.preventDefault(), { once: true })">lateCancel</a>
<a id="windowCancel" href="https://example.com/cancelled">cancelled</a><script>addEventListener("click", (event) => { if (event.target.id === "windowCancel") event.preventDefault(); });</script>
<a id="hash" href="#part">hash</a>
<a id="file" href="file:///etc/hosts">file</a>
<a id="js" href="javascript:total.textContent = 'ran'">js</a>
<a id="acme" href="acme:x">acme</a>
<a id="rel" href="./other.html">rel</a>
<a id="own" href="https://example.com/own" onclick="event.preventDefault()">own</a>
<div style="height:2000px"></div><p id="part">part</p>`;
