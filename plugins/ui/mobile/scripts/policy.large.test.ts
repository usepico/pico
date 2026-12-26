import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Page, webkit } from "playwright";
import { afterAll, beforeAll, expect, it } from "vitest";
import { build } from "@usepico/ui-mobile/build";

let dir = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "mobile-policy-"));
  await build(dir);
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

// Opens the built index.html in the engine of the phone's web view, with code as the page's own.
const inPage = async (code: string, test: (page: Page) => Promise<void>) => {
  await using browser = await webkit.launch();
  const site = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: ({ url }) => {
      const { pathname } = new URL(url);
      return new Response(Bun.file(join(dir, pathname === "/" ? "index.html" : pathname)));
    },
  });
  try {
    const page = await browser.newPage();
    await page.route("**/page.js", (route) =>
      route.fulfill({ contentType: "text/javascript", body: code }),
    );
    await page.goto(site.url.href);
    await test(page);
  } finally {
    await site.stop(true);
  }
};

it(
  "lets the page dial a relay on any host over wss:// and one on this machine over ws://, and nothing else",
  () =>
    inPage("", async (page) => {
      const refused = await page.evaluate(
        (urls) =>
          urls.filter((url) => {
            try {
              new WebSocket(url);
              return false;
            } catch {
              return true;
            }
          }),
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
    }),
  60_000,
);

const importing = `
import { Effect } from "effect";
globalThis.answer = Effect.runSync(Effect.succeed("ran"));
`;

it(
  "gives the page effect through its import map, the one inline script it runs",
  () =>
    inPage(importing, async (page) => {
      await page.waitForFunction("globalThis.answer === 'ran'");
      const refused = await page.evaluate(async () => {
        const violation = new Promise<string>((resolve) => {
          document.addEventListener(
            "securitypolicyviolation",
            ({ effectiveDirective, blockedURI }) => resolve(`${effectiveDirective} ${blockedURI}`),
          );
        });
        document.head.append(
          Object.assign(document.createElement("script"), { textContent: "answer = 'inline';" }),
        );
        return `${await violation}, ${(globalThis as { readonly answer?: string }).answer}`;
      });
      expect(refused).toBe("script-src-elem inline, ran");
    }),
  60_000,
);

it("runs a plugin's bundle that it imports from its text", async () => {
  const entry = join(import.meta.dirname, "imports-bundle.ts");
  const built = await Bun.build({
    entrypoints: [entry],
    target: "browser",
    files: {
      [entry]: `import * as Effect from "effect/Effect";
import { importInPage } from "@usepico/ui-page/browser";
void Effect.runPromise(importInPage("export default 'ran';")).then((module) => {
  globalThis.answer = module.default;
});
`,
    },
  });
  const [code] = built.outputs;
  if (code === undefined) throw new AggregateError(built.logs, "the test page did not build");
  await inPage(await code.text(), async (page) => {
    await page.waitForFunction("globalThis.answer === 'ran'", undefined, { timeout: 5_000 });
  });
}, 60_000);
