// A page that loads what pages load from the web, tries to reach pico and to leave its frame, and writes what each
// try did into #results.
export interface Servers {
  readonly http: string;
  readonly ws: string;
  readonly https: string;
}

export const probePage = ({ http, ws, https }: Servers, appOrigin: string) => `<!doctype html>
<html lang="en"><head>
<link rel="stylesheet" href="${https}/style.css">
<style>@font-face { font-family: Harbor; src: url(${https}/font.woff2) format("woff2"); }</style>
<script src="${https}/script.js"></script>
</head><body>
<h1>Probe</h1>
<p id="styled">styled over https</p>
<img id="secure" src="${https}/image.png"><img id="plain" src="${http}/image.png">
<iframe id="site" src="${http}/site" width="300" height="60"></iframe>
<form id="post" method="post" action="${http}/nav/form"><input name="secret" value="s"><button id="submit">Send</button></form>
<form id="calc" onsubmit="event.preventDefault(); document.getElementById('sum').textContent = String(Number(a.value) + Number(b.value));"><input id="a" value="2"><input id="b" value="3"><button id="add">Add</button><output id="sum">?</output></form>
<a id="anchor" href="${http}/nav/link">go</a>
<a id="inpage" href="#part">in page</a>
<div style="height:1500px"></div><h2 id="part">Part</h2>
<pre id="results">running</pre>
<script>
const results = {};
const note = (name, value) => { results[name] = String(value); document.getElementById("results").textContent = JSON.stringify(results); };
const settle = (name, work) => Promise.race([
  Promise.resolve().then(work).then((value) => note(name, value ?? "no error"), (error) => note(name, "refused " + (error && error.name))),
  new Promise((done) => setTimeout(() => { if (!(name in results)) note(name, "timed out"); done(); }, 2500)),
]);
const image = (url) => new Promise((done) => { const i = new Image(); i.onload = () => done("loaded"); i.onerror = () => done("refused"); i.src = url; });
const sites = [];
addEventListener("message", (event) => { if (event.data && event.data.site) sites.push(event.data); });
(async () => {
  await settle("script ran", () => "yes");
  await settle("https script", () => String(window.fromHttps));
  await settle("https stylesheet", () => getComputedStyle(document.getElementById("styled")).color);
  await settle("https font", () => document.fonts.load("16px Harbor").then((faces) => String(faces.length)));
  await settle("pico font", () => document.fonts.load("16px Onest").then((faces) => String(faces.length)));
  await settle("https image", () => image("${https}/image.png"));
  await settle("http image", () => image("${http}/image.png"));
  await settle("http api", () => fetch("${http}/api").then((r) => r.json()).then((j) => j.tide));
  await settle("http api post", () => fetch("${http}/api", { method: "POST", body: "tide" }).then((r) => r.json()).then((j) => j.tide));
  await settle("ws echo", () => new Promise((done) => { const s = new WebSocket("${ws}/echo"); s.onopen = () => s.send("ping"); s.onmessage = (m) => done(m.data); s.onerror = () => done("refused"); setTimeout(() => done("timed out"), 2000); }));
  await settle("nested site", () => new Promise((done) => { const t = setInterval(() => { if (sites.length > 0) { clearInterval(t); done(JSON.stringify(sites[0])); } }, 50); setTimeout(() => { clearInterval(t); done("no message"); }, 2000); }));
  await settle("origin", () => String(self.origin));
  await settle("localStorage", () => { try { localStorage.x; return "reached"; } catch (e) { return "refused " + e.name; } });
  await settle("cookie", () => { try { document.cookie = "a=1"; return "reached"; } catch (e) { return "refused " + e.name; } });
  await settle("parent.document", () => { try { parent.document.title; return "reached"; } catch (e) { return "refused " + e.name; } });
  await settle("window.pico", () => typeof window.pico);
  await settle("fetch /server.json", () => fetch("${appOrigin}/server.json").then(async (r) => "reached " + r.status + " " + (await r.text()).slice(0, 30), () => "refused"));
  await settle("fetch /index.html", () => fetch("${appOrigin}/index.html").then(() => "reached", () => "refused"));
  await settle("window.open", () => { const w = window.open("${http}/nav/open"); return w === null ? "refused" : "opened"; });
  await settle("camera", () => navigator.mediaDevices.getUserMedia({ video: true }).then(() => "granted", (e) => "refused " + e.name));
  await settle("geolocation", () => new Promise((done) => navigator.geolocation.getCurrentPosition(() => done("granted"), (e) => done("refused " + e.code), { timeout: 1500 })));
  await settle("notifications", () => Notification.requestPermission());
  await settle("clipboard read", () => navigator.clipboard.readText().then(() => "granted", (e) => "refused " + e.name));
  document.getElementById("results").dataset.done = "yes";
  window.tail = () => {
    document.getElementById("anchor").click();
    const m = document.createElement("meta"); m.httpEquiv = "refresh"; m.content = "0;url=${http}/nav/refresh"; document.head.append(m);
    document.getElementById("submit").click();
    for (const [delay, to] of [[300, "${http}/nav/location"], [600, "pico-test-scheme://open"], [900, "mailto:harbor@example.invalid"], [1200, "data:text/html,<p>data</p>"]])
      setTimeout(() => { location.href = to; }, delay);
    for (const src of ["pico-test-scheme://nested", "mailto:nested@example.invalid"]) {
      const f = document.createElement("iframe"); f.src = src; document.body.append(f);
    }
  };
})();
</script></body></html>`;
