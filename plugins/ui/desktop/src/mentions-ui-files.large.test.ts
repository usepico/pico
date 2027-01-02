import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { optionLabeled } from "../test/mention-options.ts";
import { a, inputsOf } from "../test/drafts.ts";
import { BuiltApp } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import {
  closed,
  explained,
  listOf,
  opened,
  requestTextOf,
  shapeOf,
  work,
} from "../test/mentions-window.ts";
import { chooseModel, chooseWorkspace, newPage, pressNew } from "../test/new-session.ts";
import { FirstParty } from "../test/pico.ts";

const files = [
  "plan.md",
  "zeta notes.md",
  "docs/Notes #1 [draft] \u4f60\u597d.md",
  "quartz/index.md",
];

// What the model was asked last, with the mentions of the message as its text holds them.
const mentionsIn = (requests: ReadonlyArray<{ readonly body: unknown }>) =>
  requests
    .map(({ body }) => requestTextOf(body))
    .filter((text) => text.includes("<mention"))
    .at(-1);

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the Files group of the list that @ opens in the message field", (it) => {
  it.effect(
    "offers the files and folders of the workspace's project folder after the skills, and the model's request holds the absolute path of each one picked in a session",
    () =>
      Effect.gen(function* () {
        const { home, window, field, problems } = yield* opened("", undefined, files);
        const { page } = window;
        const dir = work(home.dir);
        yield* promise(() => field.click());
        const pick = (query: string, label: string, marked?: ReadonlyArray<string>) =>
          explained(
            window,
            problems,
            Effect.gen(function* () {
              yield* promise(() => page.keyboard.type(query));
              const list = yield* settled(listOf(window), (now) => now.options.includes(label));
              expect(list.groups.at(-1)).toBe("Files");
              if (marked !== undefined)
                expect(
                  yield* promise(() =>
                    page.getByTestId("composer-ui/option").locator("mark").allInnerTexts(),
                  ),
                ).toStrictEqual(marked);
              yield* promise(() => optionLabeled(page, label).click());
            }),
          );
        yield* pick("@plan", "plan.md", ["plan"]);
        yield* pick("@zeta", "zeta notes.md");
        yield* pick("@\u4f60\u597d", "Notes #1 [draft] \u4f60\u597d.md");
        yield* pick("@quartz", "quartz");
        yield* settled(
          shapeOf(field),
          (text) =>
            text === "[plan.md] [zeta notes.md] [Notes #1 [draft] \u4f60\u597d.md] [quartz] ",
        );
        yield* promise(() => page.keyboard.type("check"));
        yield* promise(() => page.keyboard.press("Enter"));
        const [sent] = yield* settled(inputsOf(home.home, a), (all) => all.length === 1);
        expect(sent).toContain("pico/files-tools/file");
        const text = mentionsIn(
          yield* settled(
            Effect.sync(() => home.requests),
            (all) => mentionsIn(all) !== undefined,
          ),
        );
        for (const path of [
          `${dir}/plan.md`,
          `${dir}/zeta notes.md`,
          `${dir}/docs/Notes #1 [draft] \u4f60\u597d.md`,
          `${dir}/quartz`,
        ])
          expect(text, path).toContain(path);
        yield* closed(window);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "does the same in a new session whose workspace the person chose, and sends the absolute path",
    () =>
      Effect.gen(function* () {
        const { home, window, problems } = yield* opened("", undefined, files);
        const { page } = window;
        const dir = work(home.dir);
        yield* pressNew(window);
        yield* chooseWorkspace(window, "demo");
        yield* chooseModel(window, "opus-5-5");
        const { field } = newPage(window);
        yield* promise(() => field.click());
        yield* explained(
          window,
          problems,
          Effect.gen(function* () {
            yield* promise(() => page.keyboard.type("@zeta"));
            yield* settled(listOf(window), (now) => now.options.includes("zeta notes.md"));
            yield* promise(() => page.keyboard.press("Enter"));
          }),
        );
        yield* promise(() => page.keyboard.type("go"));
        yield* promise(() => page.keyboard.press("Enter"));
        const text = mentionsIn(
          yield* settled(
            Effect.sync(() => home.requests),
            (all) => mentionsIn(all) !== undefined,
          ),
        );
        expect(text).toContain(`${dir}/zeta notes.md`);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "sends the absolute path of a file named with a space, brackets, %, #, a quote, Chinese, an emoji or a leading dot",
    () =>
      Effect.gen(function* () {
        const names = [
          "a b.md",
          "[br].md",
          "h#sh.md",
          'q"uote.md',
          "\u4e2d\u6587.md",
          "\u{1F642} smile.md",
          ".dot.md",
          "[id].tsx",
          "100%.md",
        ];
        const { home, window, field, problems } = yield* opened("", undefined, names);
        const { page } = window;
        const dir = work(home.dir);
        yield* promise(() => field.click());
        for (const name of names) {
          yield* explained(
            window,
            problems,
            Effect.gen(function* () {
              yield* promise(() =>
                page.keyboard.type(`@${name.replace(/^\./u, "").split(" ")[0]}`),
              );
              yield* settled(listOf(window), (now) => now.options.includes(name));
              yield* promise(() => optionLabeled(page, name).click());
            }),
          );
        }
        yield* promise(() => page.keyboard.type("check"));
        yield* promise(() => page.keyboard.press("Enter"));
        const text = mentionsIn(
          yield* settled(
            Effect.sync(() => home.requests),
            (all) => mentionsIn(all) !== undefined,
          ),
        );
        for (const name of names) expect(text, name).toContain(`${dir}/${name}`);
        for (const name of ["[id].tsx", "100%.md"])
          expect(text, name).toContain(`<mention name="@${name}"`);
        const body = (text ?? "").slice(0, (text ?? "").indexOf("<mention"));
        for (const name of ["[id].tsx", "100%.md"]) expect(body, name).toContain(`@${name}`);
        const sentChips = yield* settled(
          promise(() =>
            page
              .getByTestId("conversation-ui/user-bubble")
              .getByTestId("composer-ui/chip")
              .allInnerTexts(),
          ),
          (shown) => shown.length === names.length,
        );
        expect(sentChips).toStrictEqual(names.map((name) => `@${name}`));
        console.warn("RUN names:", Bun.inspect(names.map((name) => `${dir}/${name}`)));
        yield* closed(window);
      }).pipe(Effect.scoped),
    240_000,
  );
});
