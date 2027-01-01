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

const launch = (home: string, args: ReadonlyArray<string>, hidden: boolean) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home, ...args],
      env: envWith(yield* tempDir),
      hidden,
    });
  });

const conversationOf = ({ page }: Window) => page.locator(`section[aria-label="Session ${s1}"]`);

const replyShowing = (window: Window) =>
  conversationOf(window)
    .locator(`[aria-label="Conversation"] > div > ol > li[data-type="${assistant}"]`)
    .filter({ hasText: "Pages:" })
    .last();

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
    const window = yield* launch(home.home.home, args, hidden);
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
    return { ...home, window, link, switcher, open, frame };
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
export const pressWithModifier = async (window: Window, target: Locator) => {
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox();
  if (box === null) throw new Error("the link has no box");
  const session = await window.page.context().newCDPSession(window.page);
  try {
    const at = {
      x: box.x + 4,
      y: box.y + box.height / 2,
      modifiers: process.platform === "darwin" ? 4 : 2,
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
