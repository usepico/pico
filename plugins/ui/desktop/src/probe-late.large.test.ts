// Temporary probes for the review of the late-plugin fix. Not for merging.
import { writeFileSync, mkdirSync } from "node:fs";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import { keysButton, mod, plus, press } from "../test/keys-home.ts";
import { launch, promise } from "../test/layout-window.ts";
import { boxReady, lateCount, lateFiles, lateInBar } from "../test/late-plugin.ts";
import { fieldOf, searchBox, tabBox, typeIn } from "../test/new-tab-box.ts";
import { notesPlugin } from "../test/palette-home.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { panel, written, type Files } from "../test/user-plugins.ts";

const out = process.env["PROBE_DIR"] ?? "/tmp/probe";
mkdirSync(out, { recursive: true });
const note = (name: string, text: string) => writeFileSync(`${out}/${name}`, text);
const gate = `await new Promise<void>((done) => {
  Reflect.set(globalThis, "releaseLate", done);
  setTimeout(done, 8000);
});`;

const homeWith = (folder: string, files: Files, extraToml = "") =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith(extraToml);
    yield* written(home.home, folder, files);
    yield* startDaemon(home);
    return home;
  });

const snapshot = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => ({
      dialogs: [...document.querySelectorAll("dialog")].map(
        (each) =>
          `${each.getAttribute("aria-label")}:${each.open ? "open" : "closed"}${each.matches(":modal") ? "+modal" : ""}`,
      ),
      menuitems: [...document.querySelectorAll("[role=menuitem]")].map((each) => each.textContent),
    })),
  );

const recordTimeline = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const events: Array<string> = [];
      Reflect.set(window, "timeline", events);
      const t0 = performance.now();
      const stamp = (what: string) => events.push(`${Math.round(performance.now() - t0)} ${what}`);
      Reflect.set(window, "stamp", stamp);
      let last = "";
      let late = false;
      new MutationObserver(() => {
        const now = [...document.querySelectorAll("dialog")]
          .map((each) => `${each.getAttribute("aria-label")}:${each.open ? "open" : "closed"}`)
          .join(" ");
        if (now !== last) stamp(`dialogs: ${now}`);
        last = now;
        const has = document.querySelector(".pico-bar-end [aria-label=late]") !== null;
        if (has !== late)
          stamp(
            has ? "second list shown: the late plugin's bar item appears" : "late bar item gone",
          );
        late = has;
      }).observe(document, { subtree: true, childList: true, attributes: true });
      stamp("recording starts");
    }),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "20 minutes",
})("probes", (it) => {
  it.effect(
    "timeline",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith("late", lateFiles);
        const window = yield* launch(home.home, yield* tempDir);
        yield* recordTimeline(window);
        yield* promise(() =>
          window.page
            .locator("[data-tab='bar:pico/keys-ui/bar'] dialog")
            .waitFor({ state: "attached" }),
        );
        yield* promise(() =>
          window.page.evaluate(() =>
            Reflect.get(window, "stamp")("first list shown: the keys-ui bar dialog exists"),
          ),
        );
        // The first plugins are mounted once the box answers, which the window does by itself a moment later.
        yield* boxReady(window);
        yield* promise(() =>
          window.page.evaluate(() => {
            Reflect.get(window, "stamp")("click on + (in page)");
            document.querySelector<HTMLElement>("[aria-label='Open a tab']")?.click();
          }),
        );
        yield* promise(() => tabBox(window).waitFor());
        yield* typeIn(tabBox(window), "Ses");
        yield* promise(() =>
          window.page.evaluate(() => {
            Reflect.get(window, "stamp")("late plugin released (stamped before it takes effect)");
            Reflect.get(window, "releaseLate")();
          }),
        );
        yield* lateInBar(window);
        yield* Effect.sleep("3 seconds");
        const events = yield* promise(() =>
          window.page.evaluate((): Array<string> => Reflect.get(window, "timeline")),
        );
        const text = events.join("\n");
        note(
          `timeline-${process.env["SIDE"] ?? "x"}.txt`,
          text + `\nbox visible at the end: ${yield* promise(() => tabBox(window).isVisible())}\n`,
        );
        console.log(text);
      }).pipe(Effect.scoped),
    300_000,
  );

  for (const way of ["plus", "mod+t", "mod+k"] as const)
    it.effect(
      `early press ${{ plus: "plus", "mod+t": "mod T", "mod+k": "mod K" }[way]}`,
      () =>
        Effect.gen(function* () {
          const home = yield* homeWith("late", lateFiles);
          const tally = { box: 0, dropdown: 0, nothing: 0 };
          const dumps: Array<unknown> = [];
          const rounds = Number(process.env["ROUNDS"] ?? 20);
          for (let round = 0; round < rounds; round++)
            yield* Effect.scoped(
              Effect.gen(function* () {
                const window = yield* launch(home.home, yield* tempDir);
                yield* promise(() =>
                  window.page
                    .locator("[data-tab='bar:pico/keys-ui/bar'] dialog")
                    .waitFor({ state: "attached" }),
                );
                yield* promise(() =>
                  window.page
                    .locator("[data-tab='bar:pico/keys-ui/bar'] button")
                    .first()
                    .waitFor({ state: "attached" }),
                );
                yield* promise(() =>
                  window.page.locator("dialog input").first().waitFor({ state: "attached" }),
                );
                yield* promise(() => plus(window).waitFor());
                if (way === "plus") yield* promise(() => plus(window).click());
                else yield* press(window, mod(way === "mod+t" ? "t" : "k"));
                const box = way === "mod+k" ? searchBox(window) : tabBox(window);
                const seen = yield* promise(async () => {
                  const deadline = Date.now() + 3000;
                  while (Date.now() < deadline) {
                    if (await box.isVisible()) return "box" as const;
                    if ((await window.page.getByRole("menuitem").count()) > 0)
                      return "dropdown" as const;
                    await new Promise((done) => setTimeout(done, 25));
                  }
                  return "nothing" as const;
                });
                tally[seen] += 1;
                if (seen === "nothing") dumps.push(yield* snapshot(window));
              }),
            );
          note(
            `early-${way.replace("+", "-")}.txt`,
            JSON.stringify({ way, rounds, tally, dumps }, null, 1),
          );
          console.log(JSON.stringify({ way, rounds, tally, dumps }));
        }).pipe(Effect.scoped),
      1_500_000,
    );

  // What the late plugin brings, in a real window: the box is kept, and the contribution shows.
  const variants: Record<string, { folder: string; files: Files }> = {
    "no bar item": {
      folder: "late",
      files: panel("late", {
        imports: gate,
        contributes: `commands: [{ id: "me/late/hello", label: "Late hello", run: Effect.succeed(null) }],`,
      }),
    },
    "palette source": {
      folder: "notes",
      files: { ...notesPlugin, "src/ui.ts": `${gate}\n${notesPlugin["src/ui.ts"]}` },
    },
    replacement: {
      folder: "late",
      files: {
        "package.json": JSON.stringify({
          name: "@me/late",
          type: "module",
          exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
        }),
        "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/late", {}), { setup: () => Effect.void });
`,
        "src/ui.ts": `${gate}
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { KeyHint } from "@usepico/keys-ui/api";
import { UiPlugin } from "@usepico/ui/client";
const Hint = Html.component({ name: "LateHint", props: KeyHint.props, model: Schema.Struct({}), message: Schema.Never }).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.kbd.children("LATE KEY"),
});
export default UiPlugin.define(UiPlugin.api("me/late", {}), { replaces: KeyHint.toLayer(Hint) });
`,
      },
    },
    "keys-ui late": { folder: "none", files: {} },
  };
  for (const [name, { folder, files }] of Object.entries(variants))
    it.effect(
      `late ${name}`,
      () =>
        Effect.gen(function* () {
          const home = yield* homeWith(folder, files);
          const window = yield* launch(home.home, yield* tempDir);
          if (name === "keys-ui late") {
            for (let tries = 0; tries < 60; tries++) {
              yield* promise(() => plus(window).click());
              if (
                yield* promise(() =>
                  tabBox(window)
                    .waitFor({ timeout: 500 })
                    .then(
                      () => true,
                      () => false,
                    ),
                )
              )
                break;
              yield* press(window, "Escape");
            }
          } else {
            yield* boxReady(window);
            yield* promise(() => plus(window).click());
          }
          yield* promise(() => tabBox(window).waitFor());
          yield* typeIn(tabBox(window), "Ses");
          yield* promise(() =>
            window.page.evaluate(() => Reflect.get(globalThis, "releaseLate")?.()),
          );
          yield* Effect.sleep("3 seconds");
          const kept = yield* promise(
            async () =>
              (await tabBox(window).isVisible()) &&
              (await fieldOf(tabBox(window)).inputValue()) === "Ses",
          );
          yield* press(window, "Escape");
          yield* promise(() => tabBox(window).waitFor({ state: "hidden" }));
          let shown = false;
          if (name === "no bar item") {
            yield* pressOpen(window);
            yield* typeIn(searchBox(window), "Late hello");
            shown = yield* promise(() =>
              window.page
                .getByRole("option", { name: /Late hello/ })
                .first()
                .waitFor({ timeout: 10_000 })
                .then(
                  () => true,
                  () => false,
                ),
            );
          } else if (name === "palette source") {
            yield* pressOpen(window);
            yield* typeIn(searchBox(window), "Sail");
            shown = yield* promise(() =>
              window.page
                .getByRole("option", { name: /Sail plan/ })
                .first()
                .waitFor({ timeout: 10_000 })
                .then(
                  () => true,
                  () => false,
                ),
            );
          } else if (name === "replacement") {
            yield* pressOpen(window);
            shown = yield* promise(() =>
              window.page
                .getByText("LATE KEY")
                .first()
                .waitFor({ timeout: 10_000 })
                .then(
                  () => true,
                  () => false,
                ),
            );
          } else {
            shown = yield* promise(() =>
              keysButton(window)
                .waitFor({ timeout: 10_000 })
                .then(
                  () => true,
                  () => false,
                ),
            );
          }
          const line = JSON.stringify({
            variant: name,
            boxKept: kept,
            contributionShown: shown,
            lateBarItems: yield* lateCount(window),
          });
          note(`variant-${name.replace(/ /g, "-")}.txt`, line);
          console.log(line);
        }).pipe(Effect.scoped),
      300_000,
    );
});

const pressOpen = (window: Window) => pressUntil(window);
const pressUntil = (window: Window) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 40; tries++) {
      yield* press(window, mod("k"));
      if (
        yield* promise(() =>
          searchBox(window)
            .waitFor({ timeout: 500 })
            .then(
              () => true,
              () => false,
            ),
        )
      )
        return;
      yield* press(window, "Escape");
    }
  });
