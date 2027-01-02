// @effect-diagnostics globalTimers:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  layerBounds,
  layerPageOf,
  pageOfHome,
  shownHomes,
  windowCount,
  writeHostsFile,
  writeOldPage,
} from "../test/hosts.ts";
import { launch, promise } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

// Two running picos that the window lists, the first shown, with the names of the prototype.
const twoHosts = Effect.gen(function* () {
  const a = yield* picoHomeWith();
  const b = yield* picoHomeWith();
  yield* startDaemon(a);
  yield* startDaemon(b);
  const userData = yield* tempDir;
  writeHostsFile(
    userData,
    [
      { home: a.home, name: "Harbor" },
      { home: b.home, name: "Harbor/pico-dev" },
    ],
    a.home,
  );
  const window = yield* launch(a.home, userData);
  yield* promise(() => window.page.locator(".pico-bar").waitFor({ timeout: 30_000 }));
  return { a, b, window, userData };
});

// A field that the test adds to the page of a host and types into, so that the page has a draft of its own to lose.
const draft = (window: Window) => window.page.locator("#switch-draft");
const addDraft = (window: Window) =>
  window.page.evaluate(() => {
    const field = document.createElement("textarea");
    field.id = "switch-draft";
    document.body.append(field);
    field.focus();
  });

// The app's menu, as a person uses it.
const chooseRow = async (window: Window, index: number) => {
  const page = layerPageOf(window);
  if (page === undefined) throw new Error("no app page");
  await page.locator("button.hosts-button").click();
  await page.getByRole("menuitemradio").nth(index).click();
};

// A key sent to the page on screen as an input event, with the modifier a platform switches by.
const pressDigit = ({ app }: Window, digit: number) =>
  app.evaluate(
    ({ BaseWindow, WebContentsView }, { digit: wanted, modifier }) => {
      for (const window of BaseWindow.getAllWindows())
        for (const view of window.contentView.children)
          if (
            view instanceof WebContentsView &&
            view.getVisible() &&
            view.webContents.getURL().startsWith("app://pico/")
          )
            view.webContents.sendInputEvent({
              type: "keyDown",
              keyCode: String(wanted),
              modifiers: [modifier],
            });
    },
    { digit, modifier: process.platform === "darwin" ? ("control" as const) : ("alt" as const) },
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("a window that keeps two hosts", (it) => {
  it.effect(
    "keeps the page, the draft and the focus of a host through a switch to another and back, without loading it again",
    () =>
      Effect.gen(function* () {
        const { a, b, window } = yield* twoHosts;
        const first = window.page;
        yield* promise(async () => {
          await addDraft(window);
          await draft(window).fill("half a sentence");
          await first.evaluate(() => Object.assign(globalThis, { marked: true }));
          await chooseRow(window, 1);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([b.home]);
          // Playwright makes the pages of a window that is never shown run as visible, so the state is read only where
          // the window is shown.
          if (process.platform === "linux")
            await expect
              .poll(() => first.evaluate(() => document.visibilityState), { timeout: 10_000 })
              .toBe("hidden");
          await chooseRow(window, 0);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([a.home]);
          expect(await first.evaluate(() => "marked" in globalThis)).toBe(true);
          expect(await draft(window).inputValue()).toBe("half a sentence");
          await expect
            .poll(() => first.evaluate(() => document.activeElement?.id), { timeout: 10_000 })
            .toBe("switch-draft");
          expect(await first.evaluate(() => document.visibilityState)).toBe("visible");
        });
      }),
    180_000,
  );

  it.effect(
    "switches to the nth host by a key sent to the page, takes the key from the page, and does nothing for a number with no host",
    () =>
      Effect.gen(function* () {
        const { a, b, window } = yield* twoHosts;
        yield* promise(async () => {
          await addDraft(window);
          await draft(window).fill("");
          await pressDigit(window, 2);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([b.home]);
          await pressDigit(window, 1);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([a.home]);
          await pressDigit(window, 7);
          await new Promise((done) => setTimeout(done, 500));
          expect(await shownHomes(window)).toEqual([a.home]);
          // The digit reached no field of the page.
          expect(await draft(window).inputValue()).toBe("");
          await expect
            .poll(() => window.page.evaluate(() => document.activeElement?.id), { timeout: 10_000 })
            .toBe("switch-draft");
        });
      }),
    180_000,
  );

  it.effect(
    "shows a host's page nothing of the other hosts: not the list, a home, a port, a stored key or a connection to another pico",
    () =>
      Effect.gen(function* () {
        const { a, b, window } = yield* twoHosts;
        yield* promise(async () => {
          await window.page.evaluate(() => localStorage.setItem("probe-of-a", "1"));
          await chooseRow(window, 1);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([b.home]);
          await expect.poll(() => pageOfHome(window, b.home), { timeout: 30_000 }).toBeDefined();
          const pageB = pageOfHome(window, b.home);
          if (pageB === undefined) throw new Error("no page of B");
          const endpointOf = async (home: string) =>
            JSON.parse(await Bun.file(`${home}/data/@usepico/server/server.json`).text()) as {
              port: number;
              token: string;
            };
          const [endpointA, endpointB] = [await endpointOf(a.home), await endpointOf(b.home)];
          const portA = endpointA.port;
          const seen = await pageB.evaluate(() => {
            const globals = Object.getOwnPropertyNames(window).map((name) => {
              try {
                return `${name}=${JSON.stringify((window as never as Record<string, unknown>)[name])}`;
              } catch {
                return name;
              }
            });
            return {
              text: globals.join("\n") + JSON.stringify(Object.keys(localStorage)) + location.href,
              bridge: Object.keys((window as never as { picoDesktop: object }).picoDesktop).sort(),
              hasLayer: "picoLayer" in window,
              stored: localStorage.getItem("probe-of-a"),
            };
          });
          for (const secret of [a.home, String(portA), "Harbor", "probe-of-a"])
            expect(seen.text).not.toContain(secret);
          expect(seen.bridge).toEqual(["chooseFolder", "closeWindow", "openFile"]);
          expect(seen.hasLayer).toBe(false);
          expect(seen.stored).toBeNull();
          const opens = ({ port, token }: { port: number; token: string }) =>
            pageB.evaluate(
              (target) =>
                new Promise<boolean>((done) => {
                  const socket = new WebSocket(
                    `ws://127.0.0.1:${target.port}/rpc?token=${encodeURIComponent(target.token)}`,
                  );
                  socket.addEventListener("open", () => {
                    socket.close();
                    done(true);
                  });
                  socket.addEventListener("error", () => done(false));
                  socket.addEventListener("close", () => done(false));
                }),
              { port, token },
            );
          expect(await opens(endpointA)).toBe(false);
          expect(await opens(endpointB)).toBe(true);
        });
      }),
    180_000,
  );

  it.effect(
    "keeps the window, the name and the menu when the page of a host closes itself or its renderer is killed, and opens the page again when that host is chosen, also the current one",
    () =>
      Effect.gen(function* () {
        const { a, b, window } = yield* twoHosts;
        yield* promise(async () => {
          const pageOf = (home: string) =>
            expect.poll(() => pageOfHome(window, home), { timeout: 30_000 });
          await chooseRow(window, 1);
          await pageOf(b.home).toBeDefined();
          const first = pageOfHome(window, b.home);
          await first?.evaluate(() => globalThis.close()).catch(() => {});
          await expect.poll(() => pageOfHome(window, b.home), { timeout: 10_000 }).toBeUndefined();
          expect(await windowCount(window)).toBe(1);
          expect(await layerPageOf(window)?.locator("button.hosts-button").innerText()).toContain(
            "pico-dev",
          );
          // Choosing the current host opens its page again.
          await chooseRow(window, 1);
          await pageOf(b.home).toBeDefined();
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([b.home]);
          await chooseRow(window, 0);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([a.home]);
          // A renderer that is killed.
          await window.app.evaluate(({ webContents }, home) => {
            for (const each of webContents.getAllWebContents())
              if (decodeURIComponent(each.getURL()).includes(home)) each.forcefullyCrashRenderer();
          }, b.home);
          await chooseRow(window, 1);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([b.home]);
          await expect
            .poll(
              () =>
                pageOfHome(window, b.home)?.evaluate(
                  () => document.querySelector(".pico-bar") !== null,
                ),
              { timeout: 30_000 },
            )
            .toBe(true);
          expect(await windowCount(window)).toBe(1);
        });
      }),
    180_000,
  );

  it.effect(
    "shows a page that does not say it leaves room below a strip of the app's own, and runs no window code of another home nor starts again for it",
    () =>
      Effect.gen(function* () {
        const a = yield* picoHomeWith();
        yield* startDaemon(a);
        const old = yield* tempDir;
        writeOldPage(old);
        const userData = yield* tempDir;
        writeHostsFile(
          userData,
          [
            { home: a.home, name: "Harbor" },
            { home: old, name: "Harbor/old" },
          ],
          a.home,
        );
        const window = yield* launch(a.home, userData);
        yield* promise(async () => {
          await window.page.locator(".pico-bar").waitFor({ timeout: 30_000 });
          await chooseRow(window, 1);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([old]);
          await expect
            .poll(() => pageOfHome(window, old)?.locator("p").innerText(), { timeout: 30_000 })
            .toBe("an older page");
          await expect
            .poll(() => layerBounds(window).then((bounds) => [bounds?.width, bounds?.height]), {
              timeout: 10_000,
            })
            .toEqual([1024, 44]);
          const top = await window.app.evaluate(({ BaseWindow, WebContentsView }) =>
            BaseWindow.getAllWindows()[0]?.contentView.children.flatMap((view) =>
              view instanceof WebContentsView &&
              view.getVisible() &&
              view.webContents.getURL().startsWith("app://pico/")
                ? [view.getBounds().y]
                : [],
            ),
          );
          expect(top).toEqual([44]);
          expect(
            await window.app.evaluate(
              () =>
                (globalThis as unknown as { harness: { relaunched: number } }).harness.relaunched,
            ),
          ).toBe(0);
          // Back on the page that leaves room, the strip is gone.
          await chooseRow(window, 0);
          await expect.poll(() => shownHomes(window), { timeout: 30_000 }).toEqual([a.home]);
          await expect
            .poll(() => layerBounds(window).then((bounds) => bounds?.width ?? 0), {
              timeout: 10_000,
            })
            .toBeLessThan(1024);
        });
      }),
    180_000,
  );
});
