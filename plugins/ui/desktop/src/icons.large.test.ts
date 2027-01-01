import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { Icons } from "@usepico/ui/client";
import { makeDirectory } from "@usepico/ui-page/testing";
import {
  BuiltApp,
  envWith,
  openApp,
  pixelOf,
  shownOnLinux,
  type Window,
} from "../test/electron.ts";
import {
  openFromMenu,
  openFromTree,
  panels,
  promise,
  settled,
  statusOf,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";

const enabled = (name: string, on: boolean) => `[plugins."${name}"]\nenabled = ${on}\n`;

const demoHome = (extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    yield* makeDirectory(project);
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    yield* script("pico/loop/create", { id: s1, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: id, session: s1 });
    return { home, daemon };
  });

const launch = (home: string) =>
  Effect.gen(function* () {
    return yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home],
      env: envWith(yield* tempDir),
    });
  });

const consoleOf = ({ page }: Window) =>
  Effect.sync(() => {
    const messages: Array<string> = [];
    page.on("console", (message) => messages.push(message.text()));
    return messages;
  });

// The path data of the symbol that draws the icon, or null when the window has none by that name.
const symbolPaths = ({ page }: Window, name: string) =>
  promise(() =>
    page.evaluate((id) => {
      const symbol = document.getElementById(`pico-icon-${id}`);
      return symbol === null
        ? null
        : [...symbol.querySelectorAll("path")].map((path) => path.getAttribute("d"));
    }, name),
  );

const strokeOf = ({ page }: Window, name: string) =>
  promise(() =>
    page.evaluate((id) => {
      const use = document.querySelector(`svg.pico-icon > use[href="#pico-icon-${id}"]`);
      return use === null || use.parentElement === null
        ? null
        : getComputedStyle(use.parentElement).strokeWidth;
    }, name),
  );

const openS1 = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    yield* promise(() => window.page.locator("form:has([data-message-field])").waitFor());
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the icons of the desktop window", (it) => {
  it.effect(
    "draws every icon through a <use> of the window's symbols, hidden from assistive technology, with the default stroke width and a scaled one for the send arrow",
    () =>
      Effect.gen(function* () {
        const { home } = yield* demoHome();
        const window = yield* launch(home.home);
        yield* openS1(window);
        const drawn = yield* promise(() =>
          window.page.evaluate(() =>
            [...document.querySelectorAll("svg.pico-icon")].map((svg) => ({
              hidden: svg.getAttribute("aria-hidden"),
              href: svg.querySelector("use")?.getAttribute("href"),
              symbol:
                document.querySelector(svg.querySelector("use")?.getAttribute("href") ?? "x") !==
                null,
            })),
          ),
        );
        expect(drawn.length).toBeGreaterThan(5);
        expect(drawn.every(({ hidden, symbol }) => hidden === "true" && symbol)).toBe(true);
        expect(yield* strokeOf(window, "plus")).toBe("1.7px");
        expect(Number.parseFloat((yield* strokeOf(window, "arrow-up")) ?? "")).toBeCloseTo(
          1.7 * 1.3,
          5,
        );
        for (const name of Object.keys(Icons.defaults)) {
          const drawing = Icons.defaults[name];
          expect(yield* symbolPaths(window, name)).toStrictEqual(drawing?.paths);
        }
        expect(
          yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).count()),
        ).toBeGreaterThan(0);
        expect(
          yield* promise(() =>
            window.page
              .locator('.dv-default-tab-action > svg.pico-icon > use[href="#pico-icon-x"]')
              .count(),
          ),
        ).toBeGreaterThan(0);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "changes panel-left and plus, also the window's own + button, in the icons already on screen when acme/swap-icons-ui is on, scales a fill drawing on a 256 canvas to the icon's box, and restores both without a reload or a new icon element when its handler returns the icons unchanged at the next change of plugins, with every other icon as it was",
    () =>
      Effect.gen(function* () {
        const toml = enabled("@acme/swap-icons-ui", true);
        const { home, daemon } = yield* demoHome(toml);
        const window = yield* launch(home.home);
        yield* openS1(window);
        const swapped = (name: string) => symbolPaths(window, name);
        yield* settled(swapped("plus"), (paths) => paths?.[0] === "M12 3v18");
        expect(yield* swapped("plus")).toStrictEqual(["M12 3v18", "M3 12h18"]);
        expect(yield* swapped("panel-left")).toStrictEqual(["M16 40h224v176H16z"]);
        for (const [name, drawing] of Object.entries(Icons.defaults))
          if (name !== "plus" && name !== "panel-left")
            expect(yield* swapped(name)).toStrictEqual(drawing.paths);
        const added = yield* promise(() =>
          window.page
            .getByRole("button", { name: "Open a tab" })
            .locator("use")
            .evaluateAll((all) => all.map((use) => use.getAttribute("href"))),
        );
        expect(added).not.toHaveLength(0);
        expect(added).toStrictEqual(added.map(() => "#pico-icon-plus"));
        const toggle = window.page
          .getByRole("button", { name: "Toggle sidebar" })
          .locator("svg.pico-icon");
        const box = yield* promise(() => toggle.boundingBox());
        const shown = yield* promise(() =>
          toggle.locator("use").evaluate((use) => {
            const rect = use.getBoundingClientRect();
            return {
              width: rect.width,
              box: use.parentElement?.getBoundingClientRect().width ?? 0,
            };
          }),
        );
        expect(shown.width / shown.box).toBeCloseTo(224 / 256, 1);
        yield* shownOnLinux(window);
        const textColor = yield* promise(() =>
          toggle.evaluate((svg) => {
            const probe = document.createElement("canvas").getContext("2d");
            if (probe === null) return [];
            probe.fillStyle = getComputedStyle(svg).color;
            probe.fillRect(0, 0, 1, 1);
            return [...probe.getImageData(0, 0, 1, 1).data.subarray(0, 3)];
          }),
        );
        const center = yield* promise(() =>
          window.page.screenshot({
            clip: {
              x: (box?.x ?? 0) + (box?.width ?? 0) / 2,
              y: (box?.y ?? 0) + (box?.height ?? 0) / 2,
              width: 1,
              height: 1,
            },
            scale: "css",
          }),
        );
        // The macOS screenshot of #5e5e68 reads back as 94, 94, 103.
        const painted = pixelOf(center);
        expect(painted).toHaveLength(3);
        painted.forEach((channel, at) =>
          expect(Math.abs(channel - (textColor[at] ?? NaN))).toBeLessThanOrEqual(1),
        );

        const loads = { count: 0 };
        window.page.on("load", () => void (loads.count += 1));
        yield* promise(() =>
          window.page.evaluate(() => {
            Reflect.set(globalThis, "swapIconsOff", true);
            Reflect.set(globalThis, "iconsBefore", [...document.querySelectorAll("svg.pico-icon")]);
          }),
        );
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* startDaemon(home);
        yield* settled(swapped("plus"), (paths) => paths?.[0] === "M5 12h14");
        expect(yield* swapped("panel-left")).toStrictEqual(Icons.defaults["panel-left"]?.paths);
        expect(loads.count).toBe(0);
        const kept = yield* promise(() =>
          window.page.evaluate(() => {
            const before: Array<Element> = Reflect.get(globalThis, "iconsBefore");
            const now = [...document.querySelectorAll("svg.pico-icon")];
            return {
              before: before.length,
              connected: before.filter((svg) => svg.isConnected).length,
              same: before.length === now.length && before.every((svg, at) => svg === now[at]),
            };
          }),
        );
        expect(kept.before).toBeGreaterThan(5);
        expect(kept).toStrictEqual({ before: kept.before, connected: kept.before, same: true });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "takes icon-stroke from a Theme handler: 1.25 for an icon and 1.25 times its scale for the send arrow",
    () =>
      Effect.gen(function* () {
        const { home } = yield* demoHome(enabled("@acme/thin-icons-ui", true));
        const window = yield* launch(home.home);
        yield* openS1(window);
        yield* settled(strokeOf(window, "plus"), (width) => width === "1.25px");
        expect(Number.parseFloat((yield* strokeOf(window, "arrow-up")) ?? "")).toBeCloseTo(
          1.25 * 1.3,
          5,
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "draws the icon acme/db-ui adds, shows the one acme/db-skin-ui replaces it with, and skips acme/icon-thief-ui, which adds table and changes x, with a warning",
    () =>
      Effect.gen(function* () {
        const toml = [
          enabled("@acme/db-ui", true),
          enabled("@acme/db-skin-ui", true),
          enabled("@acme/icon-thief-ui", true),
        ].join("");
        const { home } = yield* demoHome(toml);
        const window = yield* launch(home.home);
        const messages = yield* consoleOf(window);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/db-ui/tables");
        yield* promise(() =>
          window.page
            .locator(
              '[aria-label="Tables"] svg.pico-icon > use[href="#pico-icon-acme-db-ui-table"]',
            )
            .waitFor({ state: "attached" }),
        );
        const tableBox = yield* promise(() =>
          window.page
            .locator('[aria-label="Tables"] svg.pico-icon')
            .evaluate((svg) => [
              svg.getBoundingClientRect().width,
              svg.getBoundingClientRect().height,
            ]),
        );
        expect(tableBox).toStrictEqual([16, 16]);
        expect(yield* symbolPaths(window, "acme-db-ui-table")).toStrictEqual(["M4 4h16v16H4z"]);
        expect(yield* symbolPaths(window, "table")).toBeNull();
        expect(yield* symbolPaths(window, "x")).toStrictEqual(Icons.defaults["x"]?.paths);
        expect(
          messages.filter((message) => message.includes("the pico/ui/icons handler of")),
        ).toStrictEqual([
          expect.stringContaining(
            "the pico/ui/icons handler of acme/icon-thief-ui failed; the hook goes on without it: it added the icon table, which is outside acme-icon-thief-ui-",
          ),
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
