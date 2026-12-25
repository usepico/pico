import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium, webkit } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { build } from "@usepico/ui-mobile/build";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "mobile-policy-"));
  await build(dir);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

it("lets the page dial a relay on any host over wss:// and one on this machine over ws://, and nothing else", async () => {
  // Not every CI job installs WebKit, the engine of the app.
  const engine = existsSync(webkit.executablePath()) ? webkit : chromium;
  await using browser = await engine.launch();
  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: () => new Response(Bun.file(join(dir, "index.html"))),
  });
  try {
    const page = await browser.newPage();
    await page.route("**/page.js", (route) =>
      route.fulfill({ contentType: "text/javascript", body: "" }),
    );
    await page.goto(site.url.href);
    const refused = await page.evaluate(
      async (urls) => {
        const found: Array<string> = [];
        document.addEventListener("securitypolicyviolation", ({ blockedURI }) =>
          found.push(new URL(blockedURI).origin),
        );
        for (const url of urls)
          try {
            new WebSocket(url);
          } catch {
            // WebKit throws for a refused URL, and Chromium does not.
          }
        await new Promise((resolve) => setTimeout(resolve, 500));
        return found;
      },
      [
        "wss://relay.invalid",
        "wss://relay.invalid:8443",
        "ws://127.0.0.1:8787",
        "ws://localhost:8787",
        "ws://relay.invalid",
        "ws://192.0.2.1:8787",
      ],
    );
    expect(refused).toStrictEqual(["ws://relay.invalid", "ws://192.0.2.1:8787"]);
  } finally {
    await site.stop(true);
  }
}, 60_000);
