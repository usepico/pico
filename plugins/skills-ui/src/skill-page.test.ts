// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Query from "effect/ui/Query";
import * as TestClock from "effect/testing/TestClock";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import * as Html from "effect/ui/html/Html";
import { FilePage } from "@usepico/files-ui/api";
import { writeMention } from "@usepico/mentions/api";
import skillsUi from "@usepico/skills-ui/ui";
import { skillMention } from "@usepico/skills/api";
import type { UiPlugin } from "@usepico/ui/client";
import { claimedTarget } from "@usepico/ui/testing";
import type { Window } from "happy-dom";
import { SkillPage } from "./api.ts";

const dom = globalThis as unknown as Window;
const hrefOf = (id: string, type = skillMention) =>
  writeMention({ label: "x", type, id }).slice(5, -1);

describe("a skill mention", () => {
  const ids = [
    "/home/me/.agents/skills/code-review/SKILL.md",
    "/home/me/skills/my skill (2)/SKILL.md",
    "/home/me/技能/登录 100%/SKILL.md",
    "/s/a?b#c&d/SKILL.md",
  ];
  for (const path of ids)
    it.effect(`opens the skill page at ${path}`, () =>
      Effect.gen(function* () {
        expect(yield* claimedTarget([skillsUi], { href: hrefOf(path) })).toStrictEqual({
          feature: "pico/skills-ui/skill-page",
          props: { path },
        });
      }),
    );

  for (const [name, href] of [
    ["a relative id", hrefOf("code-review/SKILL.md")],
    ["another type", hrefOf("/s/a/SKILL.md", "pico/files-tools/file")],
  ] as const)
    it.effect(`is not claimed for ${name}`, () =>
      Effect.gen(function* () {
        expect(yield* claimedTarget([skillsUi], { href })).toBeNull();
      }),
    );

  it.effect("names its tab by the skill's folder, not by SKILL.md", () =>
    Effect.gen(function* () {
      const [title] = skillsUi.titles;
      const of = title?.of;
      if (typeof of !== "function") return yield* Effect.die("no title");
      const names = yield* Effect.forEach(["/s/code-review/SKILL.md", "/s/deploy/"], (path) =>
        of({ path }).pipe(
          Stream.take(1),
          Stream.runCollect,
          Effect.provideContext(
            Context.empty() as Context.Context<UiPlugin.Services | Query.Cache>,
          ),
        ),
      );
      expect(names).toStrictEqual([["code-review"], ["deploy"]]);
    }),
  );
});

const Root = Html.component({
  name: "Root",
  props: SkillPage.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    SkillPage.render(h, {
      key: "page",
      props: h.props,
      fallback: () => h.p("Loading the Feature"),
    }),
});

const FileStub = Html.component({
  name: "FileStub",
  props: FilePage.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p(`file page of ${h.props.path}`),
});

const shown = (withFiles: boolean) =>
  Effect.gen(function* () {
    const own = yield* Layer.build(skillsUi.features as Layer.Layer<never>);
    const context = withFiles
      ? Context.merge(own, yield* Layer.build(FilePage.toLayer(FileStub)))
      : own;
    const element = dom.document.createElement("div");
    dom.document.body.append(element);
    yield* Effect.addFinalizer(() => Effect.sync(() => element.remove()));
    yield* BrowserHost.mountEffect(Root, { path: "/s/deploy/SKILL.md" }, element as never, {
      head: false,
    }).pipe(Effect.provideContext(context as never));
    yield* Effect.repeat(Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")), {
      until: () => element.textContent !== "",
      times: 1_000,
    });
    return element.textContent;
  });

describe("the skill page", () => {
  it.effect("draws the file page of the path and nothing of its own", () =>
    Effect.gen(function* () {
      expect(yield* shown(true)).toBe("file page of /s/deploy/SKILL.md");
    }),
  );

  it.effect("says that the file page is not available while pico/files-ui is off", () =>
    Effect.gen(function* () {
      expect(yield* shown(false)).toBe("The file page is not available");
    }),
  );
});
