// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { writeMention } from "@usepico/mentions/api";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  launch,
  newSpace,
  openFromTree,
  shownIn,
  panels,
  promise,
  settled,
  spaces,
} from "../test/layout-window.ts";
import { panelWith } from "../test/panel-with.ts";
import { mentionLinksPlugins } from "../test/plugin-lists.ts";
import {
  FirstParty,
  picoHomeWith,
  type PluginList,
  replyTo,
  scriptOn,
  startDaemon,
} from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const s2 = "01KDVDNA006WS0A7AS7VS1T4S2";
const neverMade = "01KDVDNA006WS0A7AS7VS1T4S9";

let inputs = 0;
const inputId = () => `01KDVDNAZ9GMVY4WD7SY5WX${String(++inputs).padStart(3, "0")}`;

const odd = [
  "my notes.md",
  "登录.ts",
  "100%.md",
  "[id].tsx",
  "what?.md",
  "#1.md",
  "a&b.md",
  "f(1).ts",
  "notes:12",
];

const chip = (label: string, type: string, id: string) => writeMention({ label, type, id });

const world = (
  plugins: Record<string, Record<string, string>> = {},
  only: PluginList = mentionLinksPlugins,
) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith("", only);
    for (const [folder, files] of Object.entries(plugins)) yield* written(home.home, folder, files);
    const daemon = yield* startDaemon(home);
    const script = yield* scriptOn(home.home);
    const project = `${home.dir}/demo`;
    const skill = `${project}/.agents/skills/harbor-review/SKILL.md`;
    yield* Effect.promise(async () => {
      await mkdir(`${project}/.agents/skills/harbor-review`, { recursive: true });
      await writeFile(
        skill,
        "---\nname: harbor-review\ndescription: Reviews the harbor\n---\nSteps.\n",
      );
      await writeFile(`${project}/plan.md`, "the plan");
      for (const name of odd) await writeFile(`${project}/${name}`, `content of ${name}`);
    });
    const { id } = (yield* script("pico/workspaces/create", {
      name: "demo",
      projects: [project],
    })) as { readonly id: string };
    for (const session of [s1, s2]) {
      yield* script("pico/loop/create", { id: session, cwd: project, model });
      yield* script("pico/workspaces/open", { workspace: id, session });
    }
    yield* script("pico/loop/send", { session: s1, id: inputId(), text: "first" });
    yield* script("pico/loop/send", { session: s2, id: inputId(), text: "Harbor tide log" });
    const window = yield* launch(home.home, yield* tempDir);
    const problems: Array<string> = [];
    window.page.on("console", (message) => problems.push(message.text()));
    return { home, daemon, script, project, skill, window, problems };
  });

const sectionOf = (window: Window, session: string) =>
  window.page.locator(`.pico-space-dock:not([hidden]) section[aria-label="Session ${session}"]`);

const chipsIn = (window: Window, session: string) =>
  sectionOf(window, session)
    .getByTestId("conversation-ui/user-bubble")
    .getByTestId("composer-ui/chip");

// The chip with this name, which the chip says in its aria-label, and the element that frames it.
const chipOf = (window: Window, session: string, name: string) =>
  chipsIn(window, session).and(window.page.getByLabel(name, { exact: true }));

const frameOf = (window: Window, session: string, name: string) =>
  sectionOf(window, session)
    .getByTestId("composer-ui/chip-frame")
    .filter({ has: window.page.getByLabel(name, { exact: true }) });

// Opens the session from the tree, sends the text as its message and waits until the chips are drawn.
const sending = (
  { window, script }: Pick<Effect.Success<ReturnType<typeof world>>, "window" | "script">,
  text: string,
  count: number,
) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* openFromTree(window, s1);
    yield* promise(() =>
      window.page
        .locator(`section[aria-label="Session ${s1}"]`)
        .getByText(replyTo("first"))
        .waitFor({ timeout: 10_000 }),
    );
    yield* script("pico/loop/send", { session: s1, id: inputId(), text });
    const chips = chipsIn(window, s1);
    yield* settled(
      promise(() => chips.filter({ visible: true }).count()),
      (shown) => shown === count,
      "20 seconds",
    );
    return chips;
  });

// The contrast of the chip's text against what is drawn behind it: the backgrounds of the chip and all its
// ancestors, laid over each other the way the page paints them, as the computed colors give them.
const contrastOf = (chip: Locator) =>
  promise(() =>
    chip.evaluate((element) => {
      const canvas = document.createElement("canvas");
      canvas.width = 1;
      canvas.height = 1;
      const context = canvas.getContext("2d", { willReadFrequently: true });
      if (context === null) throw new Error("no canvas");
      const pixel = () => [...context.getImageData(0, 0, 1, 1).data];
      const layers: Array<string> = [];
      for (let node: Element | null = element; node !== null; node = node.parentElement)
        layers.unshift(getComputedStyle(node).backgroundColor);
      context.clearRect(0, 0, 1, 1);
      for (const layer of layers) {
        context.fillStyle = layer;
        context.fillRect(0, 0, 1, 1);
      }
      const back = pixel();
      context.clearRect(0, 0, 1, 1);
      context.fillStyle = getComputedStyle(element).color;
      context.fillRect(0, 0, 1, 1);
      const text = pixel();
      const light = ([r = 0, g = 0, b = 0]: Array<number>) => {
        const lin = (value: number) => {
          const unit = value / 255;
          return unit <= 0.04045 ? unit / 12.92 : ((unit + 0.055) / 1.055) ** 2.4;
        };
        return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
      };
      const [a, b] = [light(back), light(text)];
      return {
        ratio: (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05),
        back,
        text,
        opaque: back[3] === 255,
      };
    }),
  );

const rolesOf = (chips: ReturnType<typeof chipsIn>) =>
  promise(() => chips.evaluateAll((all) => all.map((one) => one.getAttribute("role"))));

const userPlugin = (name: string, ui: string) => ({
  "package.json": JSON.stringify({
    name: `@me/${name}`,
    type: "module",
    exports: { ".": "./src/index.ts", "./ui": "./src/ui.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
export default Plugin.define(Plugin.api("me/${name}", {}), { setup: () => Effect.succeed({}) });
`,
  "src/ui.ts": ui,
});

const pageOf = (name: string, label: string) => `import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import { readMention } from "@usepico/mentions/api";
import { Links, UiPlugin } from "@usepico/ui/client";

class Page extends Feature.Service<Page>()("me/${name}/page", {
  props: Schema.Struct({ id: Schema.String }),
}) {}

const View = Html.component({
  name: "Page",
  props: Page.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p.attr("aria-label", "${label}").children(\`${label} \${h.props.id}\`),
});

export default UiPlugin.define(UiPlugin.api("me/${name}", { features: [Page] }), {
  features: Page.toLayer(View),
  hooks: [
    Links.on("EXTENDSTAGE", (link) => {
      const mention = readMention(link.href);
      return link.target === null && mention?.type === "TYPE"
        ? { ...link, target: { feature: "me/${name}/page", props: { id: mention.id } } }
        : link;
    }),
  ],
});
`;

const words = userPlugin(
  "words",
  pageOf("words", "Word").replace("EXTENDSTAGE", "final").replace("TYPE", "me/words/word"),
);
const override = userPlugin(
  "file-override",
  pageOf("file-override", "Override")
    .replace("EXTENDSTAGE", "extend")
    .replace("TYPE", "pico/files-tools/file"),
);

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a mention chip in a sent message", (it) => {
  it.effect(
    "opens the file, skill, session and automation it names, reveals the same tab again, also from another Space, and leaves the conversation being read",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        const { window, project, skill } = w;
        const message = `Review ${chip("harbor-review", "pico/skills/skill", skill)}, ${chip("plan.md", "pico/files-tools/file", `${project}/plan.md`)}, ${chip("Harbor tide log", "pico/transcript/session", s2)} and ${chip("scratch", "pico/automation/automation", "pico/retention/scratch")} today`;
        const chips = yield* sending(w, message, 4);
        yield* settled(rolesOf(chips), (roles) => roles.every((role) => role === "link"));
        const reading = window.page.getByRole("tab", { name: "first", exact: true });
        const titles = ["harbor-review", "plan.md", "Harbor tide log", "scratch"];
        const tabsNow = () =>
          Effect.map(panels(window), (shown) =>
            shown.flat().map((tab) => tab.replace(/ \*$/u, "")),
          );
        for (const title of titles) {
          yield* promise(() => reading.click({ position: { x: 4, y: 4 } }));
          yield* promise(() => chipOf(window, s1, title).click());
          yield* settled(panels(window), (shown) => shown.flat().includes(`${title} *`));
        }
        const all = yield* tabsNow();
        expect(all.filter((tab) => titles.includes(tab))).toStrictEqual(titles);
        expect(all).toContain("first");

        for (const title of titles) {
          yield* promise(() => reading.click({ position: { x: 4, y: 4 } }));
          yield* promise(() => chipOf(window, s1, title).click());
          yield* settled(panels(window), (shown) => shown.flat().includes(`${title} *`));
          expect(yield* tabsNow()).toStrictEqual(all);
        }

        yield* newSpace(window);
        yield* settled(spaces(window), (shown) => shown.join() === "Space 1,Space 2 *");
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromTree(window, s1);
        const there = chipsIn(window, s1);
        yield* settled(
          promise(() => there.filter({ visible: true }).count()),
          (shown) => shown === 4,
          "10 seconds",
        );
        yield* promise(() => chipOf(window, s1, "plan.md").click());
        yield* settled(spaces(window), (shown) => shown.join() === "Space 1 *,Space 2");
        yield* settled(panels(window), (shown) => shown.flat().includes("plan.md *"));
        expect(yield* tabsNow()).toStrictEqual(all);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens a file whose name has a space, Chinese, %, brackets, ?, #, &, parentheses or a line suffix, each in its own tab",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        const { window, project } = w;
        const message = odd
          .map((name) => chip(name, "pico/files-tools/file", `${project}/${name}`))
          .join(" ");
        yield* sending(w, message, odd.length);
        const reading = window.page.getByRole("tab", { name: "first", exact: true });
        for (const name of odd) {
          yield* promise(() => reading.click({ position: { x: 4, y: 4 } }));
          yield* promise(() => chipOf(window, s1, name).click());
          yield* settled(panels(window), (shown) => shown.flat().includes(`${name} *`));
          yield* promise(() =>
            window.page
              .getByText(`content of ${name}`)
              .filter({ visible: true })
              .waitFor({ timeout: 10_000 }),
          );
        }
        const shown = (yield* panels(window)).flat().map((tab) => tab.replace(/ \*$/u, ""));
        expect(odd.every((name) => shown.includes(name))).toBe(true);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens a deleted file, skill, session and automation, and a session that never existed, and each page says it is gone",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        const { window, project, skill, script } = w;
        yield* Effect.promise(() => rm(`${project}/plan.md`));
        yield* Effect.promise(() => rm(skill));
        yield* script("pico/loop/archive", { session: s2, archived: true });
        yield* script("pico/loop/delete", { session: s2 });
        const message = [
          chip("harbor-review", "pico/skills/skill", skill),
          chip("plan.md", "pico/files-tools/file", `${project}/plan.md`),
          chip("Harbor tide log", "pico/transcript/session", s2),
          chip("never", "pico/transcript/session", neverMade),
          chip("gone", "pico/automation/automation", "acme/none/gone"),
        ].join(" ");
        yield* sending(w, message, 5);
        const reading = window.page.getByRole("tab", { name: "first", exact: true });
        const bodyOf = Effect.flatMap(shownIn(window, panelWith(window, "first")), (tab) =>
          promise(() => tab.innerText()),
        );
        const says = [
          ["harbor-review", "No file here"],
          ["plan.md", "No file here"],
          ["Harbor tide log", "This session was deleted."],
          ["never", "This session was deleted."],
          ["gone", "Could not find automation acme/none/gone."],
        ] as const;
        for (const [name, text] of says) {
          yield* promise(() => reading.click({ position: { x: 4, y: 4 } }));
          yield* promise(() => chipOf(window, s1, name).click());
          yield* settled(bodyOf, (body) => body.includes(text), "20 seconds");
        }
      }).pipe(Effect.scoped),
    300_000,
  );

  // The chip that the plugin that is off owns, and another chip that another plugin still opens.
  for (const [off, gray, other] of [
    ["pico/files-ui", "plan.md", "scratch"],
    ["pico/skills-ui", "harbor-review", "plan.md"],
    ["pico/automation-ui", "scratch", "harbor-review"],
  ] as const)
    it.effect(
      `leaves only the chip of its owner gray and inert while ${off} is off`,
      () =>
        Effect.gen(function* () {
          const w = yield* world(
            {},
            mentionLinksPlugins.filter((folder) => folder !== off.slice(5)),
          );
          const { window, project, skill } = w;
          const message = [
            chip("harbor-review", "pico/skills/skill", skill),
            chip("plan.md", "pico/files-tools/file", `${project}/plan.md`),
            chip("Harbor tide log", "pico/transcript/session", s2),
            chip("scratch", "pico/automation/automation", "pico/retention/scratch"),
          ].join(" ");
          const chips = yield* sending(w, message, 4);
          yield* settled(
            rolesOf(chips),
            (roles) => roles.filter((role) => role === "link").length >= 3,
          );
          const roles = yield* rolesOf(chips);
          expect(roles).toStrictEqual(
            ["harbor-review", "plan.md", "Harbor tide log", "scratch"].map((name) =>
              name === gray ? "img" : "link",
            ),
          );
          expect(
            yield* promise(() =>
              chipOf(window, s1, gray).evaluate((one) => one.getAttribute("tabindex")),
            ),
          ).toBeNull();
          const before = yield* panels(window);
          yield* promise(() => chipOf(window, s1, gray).click());
          yield* Effect.sleep("1 second");
          expect(yield* panels(window)).toStrictEqual(before);
          yield* promise(() => chipOf(window, s1, other).click());
          yield* settled(panels(window), (shown) => shown[1]?.length === 2);
          if (off === "pico/files-ui") {
            yield* promise(() =>
              window.page
                .getByRole("tab", { name: "first", exact: true })
                .click({ position: { x: 4, y: 4 } }),
            );
            yield* promise(() => chipOf(window, s1, "harbor-review").click());
            yield* settled(panels(window), (shown) => shown[1]?.length === 3);
            const tab = yield* shownIn(window, panelWith(window, "first"));
            yield* settled(
              promise(() => tab.innerText()),
              (text) => text.includes("The file page is not available"),
            );
          }
        }).pipe(Effect.scoped),
      300_000,
    );

  it.effect(
    "opens the mention a user plugin claims for its own page, and lets a user plugin that claims a file mention in the extend stage win over pico/files-ui",
    () =>
      Effect.gen(function* () {
        const w = yield* world({ words, "file-override": override });
        const { window, project } = w;
        const message = `${chip("harbor", "me/words/word", "harbor")} ${chip("plan.md", "pico/files-tools/file", `${project}/plan.md`)}`;
        const chips = yield* sending(w, message, 2);
        yield* settled(rolesOf(chips), (roles) => roles.every((role) => role === "link"));
        yield* promise(() => chipOf(window, s1, "harbor").click());
        yield* promise(() =>
          window.page.getByLabel("Word", { exact: true }).waitFor({ timeout: 10_000 }),
        );
        expect(
          yield* promise(() => window.page.getByLabel("Word", { exact: true }).innerText()),
        ).toBe("Word harbor");
        yield* promise(() =>
          window.page
            .getByRole("tab", { name: "first", exact: true })
            .click({ position: { x: 4, y: 4 } }),
        );
        yield* promise(() => chipOf(window, s1, "plan.md").click());
        yield* promise(() =>
          window.page.getByLabel("Override", { exact: true }).waitFor({ timeout: 10_000 }),
        );
        expect(
          yield* promise(() => window.page.getByLabel("Override", { exact: true }).innerText()),
        ).toBe(`Override ${project}/plan.md`);
        expect((yield* panels(window)).flat().some((tab) => tab.startsWith("plan.md"))).toBe(false);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "draws the chip of a sent message with at least 4.5:1 contrast, light and dark, at rest and on hover, keeps its box, and opens nothing from a drag",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        const { window, project, skill } = w;
        const { page } = window;
        const message = `Review ${chip("harbor-review", "pico/skills/skill", skill)} and ${chip("plan.md", "pico/files-tools/file", `${project}/plan.md`)} and ${chip("harbor", "acme/words/word", "harbor")} today please`;
        yield* sending(w, message, 3);
        const [review, plan, word] = [
          chipOf(window, s1, "harbor-review"),
          chipOf(window, s1, "plan.md"),
          chipOf(window, s1, "harbor"),
        ];
        yield* settled(rolesOf(review), ([role]) => role === "link");
        const measures: Array<string> = [];
        const low: Array<string> = [];
        for (const scheme of ["light", "dark"] as const) {
          yield* promise(() => page.emulateMedia({ colorScheme: scheme }));
          yield* Effect.sleep("500 millis");
          for (const state of ["rest", "hover", "focus"] as const) {
            yield* promise(() => page.mouse.move(2, 2));
            if (state === "hover") yield* promise(() => review.hover());
            if (state === "focus") yield* promise(() => review.focus());
            yield* Effect.sleep("500 millis");
            for (const [name, each] of [
              ["harbor-review", review],
              ["harbor", word],
            ] as const) {
              const { ratio, opaque } = yield* contrastOf(each);
              measures.push(`${scheme} ${state} chip ${name}: ${ratio.toFixed(2)} ${opaque}`);
              expect(opaque).toBe(true);
              if (ratio < 4.5) low.push(`${scheme} ${state} chip ${name}`);
            }
          }
        }
        expect(low).toStrictEqual([]);
        yield* promise(() => page.emulateMedia({ colorScheme: "light" }));
        const layout = (framed: Locator) =>
          framed.evaluate((one) => {
            const style = getComputedStyle(one);
            const box = one.getBoundingClientRect();
            return [
              style.display,
              style.padding,
              style.margin,
              style.borderWidth,
              style.fontSize,
              style.lineHeight,
              box.height,
              style.outlineStyle,
            ].join("|");
          });
        const reviewFrame = frameOf(window, s1, "harbor-review");
        const [claimed, plain] = [
          yield* promise(() => layout(reviewFrame)),
          yield* promise(() => layout(frameOf(window, s1, "harbor"))),
        ];
        expect(claimed.split("|").slice(0, 7)).toStrictEqual(plain.split("|").slice(0, 7));
        // Tab may end on a control above the chip and scroll the conversation, which moves the chip in the
        // window, so its box is measured from its paragraph.
        const boxInParagraph = () =>
          review.evaluate((one) => {
            const at = one.getBoundingClientRect();
            const from = (one.closest("p") ?? one).getBoundingClientRect();
            return { x: at.x - from.x, y: at.y - from.y, width: at.width, height: at.height };
          });
        const rect = yield* promise(boxInParagraph);
        yield* promise(async () => {
          await page.keyboard.press("Tab");
          for (let tries = 0; tries < 60; tries++) {
            const there = await review.evaluate((one) => document.activeElement === one);
            if (there) return;
            await page.keyboard.press("Tab");
          }
          throw new Error("Tab never reached the chip");
        });
        expect(yield* promise(boxInParagraph)).toStrictEqual(rect);
        expect(yield* promise(() => review.evaluate((one) => one.matches(":focus-visible")))).toBe(
          true,
        );
        expect((yield* promise(() => layout(reviewFrame))).split("|")[7]).not.toBe("none");
        yield* promise(() => page.mouse.move(2, 2));

        const tabs = () => Effect.map(panels(window), (shown) => shown.flat().length);
        const before = yield* tabs();
        const box = yield* promise(() => review.boundingBox());
        if (box === null) throw new Error("no chip box");
        const y = box.y + box.height / 2;
        const paragraph = sectionOf(window, s1)
          .getByTestId("conversation-ui/user-bubble")
          .filter({ has: page.getByLabel("harbor-review", { exact: true }) });
        const pbox = yield* promise(() => paragraph.boundingBox());
        const last = yield* promise(() => word.boundingBox());
        if (pbox === null || last === null) throw new Error("no boxes");
        yield* promise(async () => {
          await page.mouse.move(pbox.x + 2, y);
          await page.mouse.down();
          await page.mouse.move(last.x + last.width + 20, last.y + last.height / 2, { steps: 12 });
          await page.mouse.up();
        });
        yield* Effect.sleep("1 second");
        expect(yield* tabs()).toBe(before);

        const frame = frameOf(window, s1, "plan.md");
        for (const [start, end] of [
          [3, 3],
          [14, 14],
          [14, 3],
          [3, 14],
        ] as const) {
          yield* promise(() => page.mouse.move(2, 2));
          const inside = yield* promise(() => frame.boundingBox());
          if (inside === null) throw new Error("no frame box");
          const at = inside.y + inside.height / 2;
          yield* promise(async () => {
            await page.mouse.move(inside.x + start, at);
            await page.mouse.down();
            await page.mouse.move(inside.x + inside.width - end, at, { steps: 8 });
            await page.mouse.up();
          });
          yield* Effect.sleep("500 millis");
          expect(
            yield* promise(() => page.evaluate(() => String(globalThis.getSelection()))),
            `a drag from ${start}px to ${end}px short of the edges`,
          ).toContain("plan.m");
          expect(yield* tabs()).toBe(before);
        }

        yield* promise(() => page.evaluate(() => globalThis.getSelection()?.removeAllRanges()));
        yield* promise(() => page.mouse.move(2, 2));
        yield* promise(() => review.dblclick());
        yield* settled(panels(window), (shown) => shown.flat().includes("harbor-review *"));
        yield* Effect.sleep("1 second");
        expect(yield* tabs()).toBe(before + 1);

        yield* promise(() =>
          page.getByRole("tab", { name: "first", exact: true }).click({ position: { x: 4, y: 4 } }),
        );
        yield* promise(() =>
          sectionOf(window, s1)
            .getByTestId("conversation-ui/user-bubble")
            .getByText("today please")
            .dblclick(),
        );
        yield* promise(() => plan.click());
        yield* settled(panels(window), (shown) => shown.flat().includes("plan.md *"));
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens from a click 2 px inside either edge of a chip, and shows the pointer over all of it",
    () =>
      Effect.gen(function* () {
        const w = yield* world();
        const { window, project, skill } = w;
        const { page } = window;
        const message = `Review ${chip("a", "pico/skills/skill", skill)} and ${chip("plan.md", "pico/files-tools/file", `${project}/plan.md`)} and ${chip("harbor", "acme/words/word", "harbor")} today please`;
        yield* sending(w, message, 3);
        yield* settled(rolesOf(chipOf(window, s1, "a")), ([role]) => role === "link");
        const edge = (name: string, side: "left" | "right") =>
          promise(async () => {
            const frame = frameOf(window, s1, name);
            await frame.scrollIntoViewIfNeeded();
            const box = await frame.boundingBox();
            if (box === null) throw new Error("no frame box");
            const position = { x: side === "left" ? 2 : box.width - 2, y: box.height / 2 };
            await frame.hover({ position });
            const pointer = await frame.evaluate((one) => getComputedStyle(one).cursor);
            await frame.click({ position });
            return pointer;
          });
        expect(yield* edge("a", "left")).toBe("pointer");
        yield* settled(panels(window), (shown) => shown.flat().includes("harbor-review *"));
        yield* promise(() =>
          page.getByRole("tab", { name: "first", exact: true }).click({ position: { x: 4, y: 4 } }),
        );
        expect(yield* edge("plan.md", "right")).toBe("pointer");
        yield* settled(panels(window), (shown) => shown.flat().includes("plan.md *"));
        yield* promise(() =>
          page.getByRole("tab", { name: "first", exact: true }).click({ position: { x: 4, y: 4 } }),
        );
        const before = (yield* panels(window)).flat().length;
        expect(yield* edge("harbor", "left")).not.toBe("pointer");
        yield* Effect.sleep("1 second");
        expect((yield* panels(window)).flat().length).toBe(before);
      }).pipe(Effect.scoped),
    300_000,
  );
});
