import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import type * as Schema from "effect/Schema";
import { ActionName, Actions, Plugin } from "@usepico/kernel-api";
import { parse } from "@usepico/markdown-ui/parse";
import { type Script, withKernel } from "@usepico/kernel/testing";
import markdownUi from "@usepico/markdown-ui";
import { MarkdownUiApi, replyEmbeds } from "@usepico/markdown-ui/api";
import { UiApi } from "@usepico/ui/api";
import { SessionId } from "@usepico/transcript/api";

// Each markdown text with the destinations of the images it shows.
const corpus: ReadonlyArray<readonly [markdown: string, shown: ReadonlyArray<string>]> = [
  ["![a](/a.png)", ["/a.png"]],
  ["one ![a](/a.png) two ![b](/b.png) again ![a](/a.png)", ["/a.png", "/b.png"]],
  ['![a](/a.png "a title")', ["/a.png"]],
  ["![a][shot] ![shot] ![none][gone]\n\n[shot]: /ref.png", ["/ref.png"]],
  ["![a](</my shots/a.png>)", ["/my shots/a.png"]],
  ["![a](/my shots/a.png)", []],
  ["![a](/my%20shots/a.png)", ["/my%20shots/a.png"]],
  ["![a](/a\\_b\\(1\\).png) ![b](/b(2).png)", ["/a_b(1).png", "/b(2).png"]],
  ["![a](/a&amp;b&#32;&copy;.png) ![b](/a&ampb.png)", ["/a&b \u00a9.png", "/a&ampb.png"]],
  ["\\![a](/a.png)", []],
  ["![](/empty.png) ![]()", ["/empty.png", ""]],
  ["- one\n- ![a](/item.png)\n\n  1. ![b](/deep.png)", ["/item.png", "/deep.png"]],
  ["- [x] ![a](/task.png)", ["/task.png"]],
  ["> quoted ![a](/quote.png)\n> > ![b](/deeper.png)", ["/quote.png", "/deeper.png"]],
  ["| ![h](/head.png) | b |\n|-|-|\n| a | ![c](/cell.png) |", ["/head.png", "/cell.png"]],
  ["| a | b |\n|-|-|\n| `x | ![c](/split.png)` |", ["/split.png"]],
  ["[![a](/linked.png)](https://example.com)", ["/linked.png"]],
  ["**bold ![a](/b.png)** *![b](/i.png)* ~~![c](/d.png)~~", ["/b.png", "/i.png", "/d.png"]],
  ["# Title ![a](/h1.png)\n\nUnder ![b](/h2.png)\n===", ["/h1.png", "/h2.png"]],
  ["![out ![in](/in.png)](/out.png)", ["/out.png"]],
  ["![out [![in](/in.png)](/x)](/out.png) ![in](/in.png)", ["/out.png", "/in.png"]],
  ["```md\n![a](/fence.png)\n```", []],
  ["text\n\n    ![a](/indented.png)", []],
  ["`![a](/code.png)` and ``![b](/code.png)``", []],
  ['<img src="/tag.png">\n\n<div>\n![a](/html.png)\n</div>', []],
  ["inline <b>![a](/between.png)</b>", ["/between.png"]],
  [
    "![a](https://example.com/a.png) ![w](HTTP://example.com/w.png) ![b](data:image/png;base64,AA==)",
    ["https://example.com/a.png", "HTTP://example.com/w.png", "data:image/png;base64,AA=="],
  ],
  ["![a](~/a.png) ![b](./b.png) ![c](../c.png)", ["~/a.png", "./b.png", "../c.png"]],
];

// pico/markdown-ui on a kernel beside a pico/ui that does nothing, which it requires.
const withMarkdownUi = <A, E>(script: Script<A, E>) =>
  withKernel(
    [
      ["ui", Plugin.define(UiApi, { setup: () => Effect.succeed({}) })],
      ["markdown-ui", markdownUi],
    ],
    script,
  );

const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const type = ActionName.make("acme/frame-ui/frame");

// The destinations pico/markdown-ui shows an embed for when it gets one for each given path.
const drawnFor = (markdown: string, paths: ReadonlyArray<string>) => {
  const drawn = new Set<string>();
  const visit = (value: unknown): void => {
    if (typeof value !== "object" || value === null) return;
    if ("kind" in value && value.kind === "embed" && "href" in value) drawn.add(String(value.href));
    for (const each of Object.values(value)) visit(each);
  };
  visit(
    parse(
      markdown,
      paths.map((path) => ({ path, type, data: null })),
    ),
  );
  return [...drawn];
};

it.effect("finds the images pico/markdown-ui shows for a text, and no other", () =>
  withMarkdownUi(
    Effect.gen(function* () {
      const written = "in fence indented code html tag gone"
        .split(" ")
        .map((name) => `/${name}.png`);
      const web = ["https://example.com/a.png", "HTTP://example.com/w.png"];
      const candidates = [
        ...new Set([...corpus.flatMap(([, paths]) => paths), ...written, ...web]),
      ];
      const found = Object.fromEntries(
        yield* Effect.forEach(corpus, ([markdown]) =>
          Effect.map(
            Actions.call(MarkdownUiApi.actions.destinations, { texts: [markdown] }),
            (paths) => [markdown, paths] as const,
          ),
        ),
      );
      const expected = Object.fromEntries(corpus);
      expect(found).toStrictEqual(expected);
      expect(
        Object.fromEntries(corpus.map(([markdown]) => [markdown, drawnFor(markdown, candidates)])),
      ).toStrictEqual(expected);
    }),
  ),
);

type Given = { path: string; type: ActionName; data: Schema.Json };

const normalized = (file: string) => file.replace("/./", "/");

const reply = (text: string, embeds: Array<Given> = [], cwd = "/w") => ({
  session: S1,
  cwd,
  content: [{ type: "text" as const, text }],
  embeds,
});

// The handler over a folder of the files named in found. tried lists each file it was asked for.
const over = (found: ReadonlyArray<string>) => {
  const tried: Array<string> = [];
  const handler = replyEmbeds({
    type,
    homedir: "/home",
    embed: (file) => {
      tried.push(file);
      return Effect.succeed(
        found.includes(normalized(file)) ? { file: normalized(file) } : undefined,
      );
    },
  });
  return { handler, tried };
};

// The handler on a reply that names stuck.png, whose read never ends and cannot be interrupted,
// late.png, whose read ends after that of good.png, and slow.png, whose read never ends. stopped is
// done once the read of slow.png is interrupted.
const stuckReply = Effect.gen(function* () {
  const reading = yield* Deferred.make<void>();
  const goodRead = yield* Deferred.make<void>();
  const stopped = yield* Deferred.make<void>();
  const handler = replyEmbeds({
    type,
    homedir: "/home",
    embed: (file) => {
      if (file === "/w/stuck.png") return Effect.uninterruptible(Effect.never);
      if (file === "/w/late.png")
        return Effect.as(Effect.andThen(Deferred.await(goodRead), Effect.yieldNow), "late");
      if (file === "/w/good.png") return Effect.as(Deferred.succeed(goodRead, undefined), "good");
      return Effect.andThen(Deferred.succeed(reading, undefined), Effect.never).pipe(
        Effect.onInterrupt(() => Deferred.succeed(stopped, undefined)),
      );
    },
  });
  const fiber = yield* Effect.forkDetach(
    handler(reply("![](stuck.png) ![](late.png) ![](good.png) ![](slow.png)")),
  );
  yield* Deferred.await(reading);
  return { fiber, stopped };
});

const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

const test = (title: string, script: Script<void>) =>
  it.effect(title, () => withMarkdownUi(script));

describe("the reply hook handler", () => {
  test(
    "adds one embed of its type for each distinct path whose file gives data, in the order the text has them, and leaves the content as it is",
    Effect.gen(function* () {
      const { handler } = over(["/w/a.png", "/w/b.png"]);
      const said = "![a](a.png) ![none](none.png) ![b](b.png) ![a](a.png)";
      const result = yield* handler(reply(said));
      expect(result).toStrictEqual({
        ...reply(said),
        embeds: [
          { path: "a.png", type, data: { file: "/w/a.png" } },
          { path: "b.png", type, data: { file: "/w/b.png" } },
        ],
      });
    }),
  );

  test(
    "reads a destination from the cwd, the home folder or an absolute path, and tries the file as written before its percent-decoded name",
    Effect.gen(function* () {
      const files = [
        "/w/project/out/a.png",
        "/home/h.png",
        "/my shots/s.png",
        "/w/project/out/b%20c.png",
        "/w/project/out/b c.png",
        "/w/project/out/50%.png",
      ];
      const { handler } = over(files);
      const said = [
        "![](./out/a.png)",
        "![](~/h.png)",
        "![](</my shots/s.png>)",
        "![](/my%20shots/s.png)",
        "![](out/b%20c.png)",
        "![](out/50%.png)",
      ].join("\n");
      const { embeds } = yield* handler(reply(said, [], "/w/project"));
      expect(embeds.map(({ path, data }) => [path, data])).toStrictEqual([
        ["./out/a.png", { file: "/w/project/out/a.png" }],
        ["~/h.png", { file: "/home/h.png" }],
        ["/my shots/s.png", { file: "/my shots/s.png" }],
        ["/my%20shots/s.png", { file: "/my shots/s.png" }],
        ["out/b%20c.png", { file: "/w/project/out/b%20c.png" }],
        ["out/50%.png", { file: "/w/project/out/50%.png" }],
      ]);
    }),
  );

  test(
    "asks for nothing named by a destination with a scheme, in code or in no image syntax",
    Effect.gen(function* () {
      const { handler, tried } = over([]);
      const said = [
        "![x](https://example.com/a.png) ![x](file:///w/a.png) ![x](data:image/png;base64,AA==)",
        "`![x](code.png)`\n\n```\n![x](fenced.png)\n```\n\nSee plain.png and [link](linked.png)",
      ].join("\n\n");
      const given = reply(said);
      expect(yield* handler(given)).toStrictEqual(given);
      expect(tried).toStrictEqual([]);
    }),
  );

  test(
    "leaves alone a path that already has an embed, also another plugin's, and adds the others after it",
    Effect.gen(function* () {
      const { handler, tried } = over(["/w/a.png", "/w/b.png"]);
      const other = { path: "a.png", type: ActionName.make("acme/other-ui/other"), data: "kept" };
      const result = yield* handler(reply("![](a.png) ![](b.png)", [other]));
      expect(result.embeds).toStrictEqual([
        other,
        { path: "b.png", type, data: { file: "/w/b.png" } },
      ]);
      expect(tried).toStrictEqual(["/w/b.png"]);
    }),
  );

  test(
    "hands each http and https destination to web as a URL, once, and no other destination, keeps the destination as written as the embed's path, and gives embed only the paths",
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const tried: Array<string> = [];
      const handler = replyEmbeds({
        type,
        homedir: "/home",
        embed: (file) => (tried.push(file), Effect.undefined),
        web: (url, session) => {
          asked.push(`${url.href} ${session}`);
          return Effect.succeed(url.pathname === "/none.png" ? undefined : { from: url.href });
        },
      });
      const said = [
        "![a](https://h.test/a.png) ![none](https://h.test/none.png) ![a](https://h.test/a.png)",
        "![u](HTTPS://H.test/U.png) ![plain](http://h.test/b.png) ![m](mailto:a@h.test)",
        "![f](file:///w/f.png) ![d](data:image/png;base64,AA==) ![p](p.png)",
        "[link](https://h.test/link.png) `![code](https://h.test/code.png)`",
      ].join("\n");
      const { embeds } = yield* handler(reply(said));
      expect(embeds).toStrictEqual([
        { path: "https://h.test/a.png", type, data: { from: "https://h.test/a.png" } },
        { path: "HTTPS://H.test/U.png", type, data: { from: "https://h.test/U.png" } },
        { path: "http://h.test/b.png", type, data: { from: "http://h.test/b.png" } },
      ]);
      expect(asked).toStrictEqual([
        `https://h.test/a.png ${S1}`,
        `https://h.test/none.png ${S1}`,
        `https://h.test/U.png ${S1}`,
        `http://h.test/b.png ${S1}`,
      ]);
      expect(tried).toStrictEqual(["/w/p.png"]);
    }),
  );

  test(
    "does not ask web for an address that already has an embed, also another plugin's",
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const handler = replyEmbeds({
        type,
        homedir: "/home",
        embed: () => Effect.undefined,
        web: (url) => (asked.push(url.href), Effect.succeed("web")),
      });
      const other = { path: "https://h.test/a.png", type: ActionName.make("acme/o-ui/o"), data: 1 };
      const { embeds } = yield* handler(
        reply("![](https://h.test/a.png) ![](https://h.test/b.png)", [other]),
      );
      expect(embeds).toStrictEqual([other, { path: "https://h.test/b.png", type, data: "web" }]);
      expect(asked).toStrictEqual(["https://h.test/b.png"]);
    }),
  );

  const never = Effect.never;
  const slots = (title: string, said: string, expected: ReadonlyArray<string>) =>
    test(
      title,
      Effect.gen(function* () {
        const handler = replyEmbeds({
          type,
          homedir: "/home",
          embed: (file) => (file.includes("stuck") ? never : Effect.succeed("local")),
          web: (url) => (url.pathname.includes("stuck") ? never : Effect.succeed("web")),
        });
        const running = yield* Effect.forkChild(handler(reply(said)));
        yield* settle;
        yield* TestClock.adjust("5 seconds");
        const { embeds } = yield* Fiber.join(running);
        expect(embeds.map(({ path }) => path)).toStrictEqual(expected);
      }),
    );

  const four = [1, 2, 3, 4];
  slots(
    "keeps a local embed when four web addresses never answer",
    `${four.map((n) => `![](https://h.test/stuck${n}.png)`).join(" ")} ![](good.png)`,
    ["good.png"],
  );
  slots(
    "keeps a web embed when four files never read",
    `${four.map((n) => `![](stuck${n}.png)`).join(" ")} ![](https://h.test/good.png)`,
    ["https://h.test/good.png"],
  );

  test(
    "keeps the embeds of the other addresses when web fails for one",
    Effect.gen(function* () {
      const handler = replyEmbeds({
        type,
        homedir: "/home",
        embed: () => Effect.undefined,
        web: (url) =>
          url.pathname === "/bad.png" ? Effect.die("unreachable") : Effect.succeed("ok"),
      });
      const { embeds } = yield* handler(
        reply("![](https://h.test/bad.png) ![](https://h.test/good.png)"),
      );
      expect(embeds).toStrictEqual([{ path: "https://h.test/good.png", type, data: "ok" }]);
    }),
  );

  it.effect("leaves a reply as it is while pico/markdown-ui is off", () =>
    withKernel(
      [["ui", Plugin.define(UiApi, { setup: () => Effect.succeed({}) })]],
      Effect.gen(function* () {
        const asked: Array<string> = [];
        const handler = replyEmbeds({
          type,
          homedir: "/home",
          embed: (file) => (asked.push(file), Effect.succeed("file")),
          web: (url) => (asked.push(url.href), Effect.succeed("web")),
        });
        const given = reply("![a](a.png) ![b](https://h.test/b.png)");
        expect(yield* handler(given)).toStrictEqual(given);
        expect(asked).toStrictEqual([]);
      }),
    ),
  );

  test(
    "keeps the embeds of the other paths when one cannot be made",
    Effect.gen(function* () {
      const handler = replyEmbeds({
        type,
        homedir: "/home",
        embed: (file) =>
          file.endsWith("bad.png") ? Effect.die("unreadable") : Effect.succeed("ok"),
      });
      const { embeds } = yield* handler(reply("![](bad.png) ![](good.png)"));
      expect(embeds).toStrictEqual([{ path: "good.png", type, data: "ok" }]);
    }),
  );

  test(
    "keeps the embeds made within 5 seconds when another one is not",
    Effect.gen(function* () {
      const handler = replyEmbeds({
        type,
        homedir: "/home",
        embed: (file) => (file.endsWith("huge.png") ? Effect.never : Effect.succeed("small")),
      });
      const running = yield* Effect.forkChild(handler(reply("![](huge.png) ![](small.png)")));
      yield* settle;
      yield* TestClock.adjust("4999 millis");
      expect(running.pollUnsafe()).toBeUndefined();
      yield* TestClock.adjust("1 millis");
      const { embeds } = yield* Fiber.join(running);
      expect(embeds).toStrictEqual([{ path: "small.png", type, data: "small" }]);
    }),
  );

  test(
    "keeps the embeds made within 5 seconds, in the text's order, when the read of another one hangs and cannot be interrupted, and the reads still going are stopped",
    Effect.gen(function* () {
      const { fiber, stopped } = yield* stuckReply;
      yield* TestClock.adjust("5 seconds");
      yield* settle;
      expect(yield* Deferred.isDone(stopped)).toBe(true);
      expect(fiber.pollUnsafe()).toMatchObject({
        _tag: "Success",
        value: { embeds: [{ path: "late.png" }, { path: "good.png" }] },
      });
    }),
  );

  test(
    "stops embedding when the handler is interrupted, though a read hangs",
    Effect.gen(function* () {
      const { fiber, stopped } = yield* stuckReply;
      fiber.interruptUnsafe();
      yield* settle;
      expect(yield* Deferred.isDone(stopped)).toBe(true);
      expect(fiber.pollUnsafe()).toMatchObject({ _tag: "Failure" });
    }),
  );
});
