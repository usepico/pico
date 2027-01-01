import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, it } from "vitest";
import type { Page } from "playwright";
import { BuiltApp } from "../test/electron.ts";
import { phoneHost } from "../test/phone-window.ts";
import { FirstParty, paletteOff, saying } from "../test/pico.ts";
import { ask } from "../test/shots/ask.ts";
import { composerUi } from "../test/shots/composer-ui.ts";
import type { PluginShots, Shot } from "../test/shots/define.ts";
import { decode } from "../test/shots/png.ts";
import { panel } from "../test/user-plugins.ts";
import { stillPicture, takeShots } from "../test/shots/take.ts";

const repo = `${import.meta.dirname}/../../../..`;

it("takes only the named plugin's pictures from the real app, at twice the size", async () => {
  const out = `${process.env["TMPDIR"] ?? "/tmp"}/readme-shots-${process.pid}`;
  try {
    const run = Bun.spawnSync(
      ["bun", "plugins/ui/desktop/test/shots/cli.ts", "ask", "--check", "--out", out],
      { cwd: repo },
    );
    const lines = run.stdout.toString().split("\n");
    expect(lines.filter((line) => line.includes("/docs/"))).toHaveLength(1);
    const taken = decode(await Bun.file(`${out}/plugins/ask/docs/card.png`).bytes());
    expect(taken.width).toBe(1128);
    expect(await Bun.file(`${out}/plugins/composer-ui/docs/parts.png`).exists()).toBe(false);
  } finally {
    Bun.spawnSync(["rm", "-rf", out]);
  }
}, 180_000);

const takeRun = (plugins: ReadonlyArray<PluginShots>) =>
  Effect.runPromise(
    takeShots(plugins).pipe(Effect.provide(Layer.mergeAll(BuiltApp.layer, FirstParty.layer))),
  );

it("takes the pictures of the other plugins when one plugin's prepare fails", async () => {
  const card = ask.shots[0] as Shot;
  const outcomes = await takeRun([
    {
      plugin: "unprepared",
      prepare: () => {
        throw new Error("the run did not end\n    at somewhere");
      },
      shots: [card],
    },
    ask,
  ]);
  expect(outcomes).toHaveLength(2);
  expect(outcomes[0]).toEqual({
    path: "plugins/unprepared/docs/card.png",
    failed: "preparing its data: the run did not end",
  });
  expect(outcomes[1]).toHaveProperty("png");
}, 180_000);

it("takes the pictures of the other homes when one home cannot start", async () => {
  const card = ask.shots[0] as Shot;
  const outcomes = await takeRun([
    {
      plugin: "broken",
      home: "own",
      toml: "this is [not toml",
      prepare: () => Effect.void,
      shots: [card],
    },
    ask,
  ]);
  expect(outcomes).toHaveLength(2);
  expect(outcomes[0]).toHaveProperty("png");
  expect(outcomes[1]).toMatchObject({ path: "plugins/broken/docs/card.png" });
  expect(outcomes[1]).toHaveProperty("failed", expect.stringMatching(/^starting its home: /));
}, 180_000);

it("takes the other pictures when one fails, and shows a conversation of several turns", async () => {
  const card = ask.shots[0] as Shot;
  const session = "01KDVDNA006WS0A7AS7VS1T4S3";
  const outcomes = await takeRun([
    {
      plugin: "ask",
      prepare: (scene) =>
        Effect.gen(function* () {
          yield* ask.prepare(scene);
          yield* scene.file("src/billing.ts", "export const invoice = 1;\n");
          yield* scene.chat(session, saying("First answer"));
          yield* scene.chat(session, saying("Second answer"));
        }),
      shots: [
        { ...card, name: "before" },
        {
          ...card,
          name: "broken",
          marks: [
            { on: "[data-ask-card]", label: "1" },
            { on: "[data-no-such-part]", label: "2" },
          ],
        },
        {
          name: "turns",
          session,
          act: (page) => page.getByText("First answer", { exact: true }).waitFor(),
          wait: 'text="Second answer"',
          shoot: ["form:has([data-message-field])"],
        },
        { ...card, name: "after" },
      ],
    },
  ]);
  const [before, broken, turns, after] = outcomes;
  expect(outcomes.map(({ path }) => path)).toEqual([
    "plugins/ask/docs/before.png",
    "plugins/ask/docs/broken.png",
    "plugins/ask/docs/turns.png",
    "plugins/ask/docs/after.png",
  ]);
  expect(broken).toMatchObject({
    failed: expect.stringContaining("no element matches [data-no-such-part]"),
  });
  expect(turns).toHaveProperty("png");
  expect(before).toHaveProperty("png");
  expect(after).toHaveProperty("png");
  expect(
    Buffer.from((after as { png: Uint8Array }).png).equals(
      Buffer.from((before as { png: Uint8Array }).png),
    ),
  ).toBe(true);
}, 180_000);

it("keeps a failed plugin's files out of another plugin's picture", async () => {
  const sharing = { ...composerUi, home: "shared" } as const;
  const alone = await takeRun([sharing]);
  const outcomes = await takeRun([
    {
      plugin: "messy",
      prepare: (scene) =>
        Effect.andThen(scene.file("src/billing.t-example.ts", "export {};\n"), Effect.die("no")),
      shots: [ask.shots[0] as Shot],
    },
    sharing,
  ]);
  expect(outcomes[0]).toMatchObject({ failed: "preparing its data: no" });
  const [picture] = alone;
  expect(picture).toHaveProperty("png");
  expect(
    Buffer.from((outcomes[1] as { png: Uint8Array }).png).equals(
      Buffer.from((picture as { png: Uint8Array }).png),
    ),
  ).toBe(true);
}, 180_000);

it("gives a plugin with a home of its own a home that holds none of the other plugins' sessions", async () => {
  const seen: Record<string, number> = {};
  const counting = (plugin: string, home: "shared" | "own", session: string): PluginShots => ({
    plugin,
    home,
    prepare: (scene) =>
      Effect.gen(function* () {
        yield* scene.chat(session, saying("Hello"));
        seen[plugin] = (
          (yield* scene.call("pico/transcript/list", {})) as ReadonlyArray<unknown>
        ).length;
      }),
    shots: [],
  });
  await takeRun([
    counting("first", "shared", "01KDVDNA006WS0A7AS7VS1T4S1"),
    counting("alone", "own", "01KDVDNA006WS0A7AS7VS1T4S2"),
    counting("second", "shared", "01KDVDNA006WS0A7AS7VS1T4S3"),
  ]);
  expect(seen).toEqual({ first: 1, second: 2, alone: 1 });
}, 240_000);

it("gives a plugin with a home of its own its window size, a user plugin, and a page clock that reads a fixed time at noon", async () => {
  const fixed = 1894678200000;
  const seen: Record<string, unknown> = {};
  const [day, listed] = await takeRun([
    {
      plugin: "dated",
      home: "own",
      size: { width: 700, height: 500 },
      toml: `${paletteOff}[plugins."@me/hello"]\nenabled = true\n`,
      plugins: { hello: panel("hello") },
      prepare: (scene) =>
        Effect.gen(function* () {
          const made = yield* scene.workspace("alpha");
          yield* made.create("01KDVDNA006WS0A7AS7VS1T4S4");
          seen["asked"] = yield* scene.call("me/hello/ask", {});
          const all = (yield* scene.call("pico/workspaces/list", {})) as ReadonlyArray<{
            readonly name: string;
          }>;
          seen["workspaces"] = all.map(({ name }) => name);
          const { plugins } = (yield* scene.call("pico/daemon/plugins", {})) as {
            readonly plugins: ReadonlyArray<{
              readonly package: string;
              readonly status: { readonly _tag: string };
            }>;
          };
          seen["paletteOn"] =
            plugins.find((row) => row.package === "@usepico/palette-ui")?.status._tag === "On";
          yield* scene.clock(fixed);
        }),
      shots: [
        {
          name: "day",
          act: async (page) => {
            seen["page"] = await page.evaluate(() => ({
              utc: new Intl.DateTimeFormat("en-GB", {
                dateStyle: "short",
                timeStyle: "medium",
                timeZone: "UTC",
              }).format(),
              hour: Number(
                new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23" }).format(),
              ),
              width: innerWidth,
            }));
          },
          wait: "body",
          shoot: ["body"],
          margin: 0,
          limit: { width: 300, height: 200 },
        },
        {
          name: "list",
          list: true,
          wait: 'nav[aria-label="Sessions"]',
          shoot: ['nav[aria-label="Sessions"]'],
        },
      ],
    },
  ]);
  expect(seen).toEqual({
    asked: 1,
    workspaces: ["alpha"],
    paletteOn: false,
    page: { utc: "15/01/2030, 03:30:00", hour: 12, width: 700 },
  });
  expect(day).toHaveProperty("png");
  const picture = decode((day as { png: Uint8Array }).png);
  expect([picture.width, picture.height]).toEqual([600, 400]);
  expect(listed).toHaveProperty("png");
}, 240_000);

it("takes a picture once the window has stopped changing", async () => {
  const [late] = await takeRun([
    {
      plugin: "late",
      prepare: () => Effect.void,
      shots: [
        {
          name: "late",
          act: async (page) => {
            await page.evaluate(() => {
              const square = document.createElement("div");
              square.id = "late";
              square.style.cssText =
                "position:fixed;left:0;top:0;width:40px;height:40px;background:rgb(0,0,255)";
              document.body.append(square);
            });
            void page.waitForTimeout(400).then(() =>
              page.evaluate(() => {
                const square = document.getElementById("late");
                if (square !== null) square.style.background = "rgb(255,0,0)";
              }),
            );
          },
          wait: "#late",
          shoot: ["#late"],
          margin: 0,
        },
      ],
    },
  ]);
  expect(late).toHaveProperty("png");
  const picture = decode((late as { png: Uint8Array }).png);
  expect([picture.width, picture.height]).toEqual([80, 80]);
  const at = ((picture.height >> 1) * picture.width + (picture.width >> 1)) * 4;
  expect(Array.from(picture.pixels.subarray(at, at + 3))).toEqual([255, 0, 0]);
}, 240_000);

it("takes the picture of a scrolling area without its scrollbar, and leaves it in the next shot", async () => {
  const scroller = { wait: "#scroller", shoot: ["#scroller"], margin: 0 };
  const outcomes = await takeRun([
    {
      plugin: "scrolling",
      prepare: () => Effect.void,
      shots: [
        {
          name: "hidden",
          act: (page) =>
            page.evaluate(() => {
              const box = document.createElement("div");
              box.id = "scroller";
              box.style.cssText =
                "position:fixed;left:0;top:0;width:100px;height:100px;overflow:scroll";
              const inner = document.createElement("div");
              inner.style.height = "400px";
              box.append(inner);
              document.body.append(box);
            }),
          withoutScrollbars: true as const,
          ...scroller,
        },
        { name: "shown", ...scroller },
        { name: "hiddenAgain", withoutScrollbars: true as const, ...scroller },
      ],
    },
  ]);
  const [hidden, shown, again] = outcomes.map((outcome) =>
    "png" in outcome ? Buffer.from(outcome.png).toString("base64") : outcome,
  );
  expect(typeof hidden).toBe("string");
  expect(shown).not.toEqual(hidden);
  expect(again).toEqual(hidden);
}, 240_000);

it("keeps capturing until three captures in a row agree", async () => {
  const frames = ["a", "a", "b", "b", "b", "c"];
  let taken = 0;
  let waits = 0;
  const page = {
    evaluate: async () => ({ x: 0, y: 0, width: 1, height: 1 }),
    screenshot: async () => Buffer.from(frames[taken++] ?? "z"),
    waitForTimeout: async () => {
      waits += 1;
    },
  } as unknown as Page;
  const picture = await stillPicture(page, { name: "x", wait: "body", shoot: ["body"] });
  expect(Buffer.from(picture).toString()).toBe("b");
  expect(taken).toBe(5);
  expect(waits).toBe(4);
});

// The stand-in answers for a paired host, with a bar and the host's name, while the page finds the daemon through a
// home file, which the real app never combines with a paired host. The picture shows what a person with a paired
// host sees; the home file is only how the window reaches the test's daemon.
it("takes the phone's page of a plugin that asks for it, at a phone's size, as the app shows a paired host's", async () => {
  const [outcome] = await takeRun([
    {
      plugin: "phoned",
      home: "own",
      phone: true,
      prepare: () => Effect.void,
      shots: [
        {
          name: "page",
          act: async (page) => {
            await page.getByText(phoneHost.name, { exact: true }).waitFor({ timeout: 20_000 });
            const touch = await page.evaluate(
              () => matchMedia("(pointer: coarse)").matches && matchMedia("(hover: none)").matches,
            );
            if (!touch) throw new Error("the page has no touch input");
            if (await page.getByRole("button", { name: "Hosts", exact: true }).isVisible())
              throw new Error("the page shows a Hosts button that the app has no use for");
          },
          wait: "#bar",
          shoot: ["body"],
          margin: 0,
        },
      ],
    },
  ]);
  expect(outcome).toHaveProperty("png");
  const { width, height } = decode((outcome as { png: Uint8Array }).png);
  expect([width, height]).toEqual([780, 1688]);
}, 180_000);

it("draws a mark on an element at the window's corner whole, not cut by the picture's edge", async () => {
  const [outcome] = await takeRun([
    {
      plugin: "cornered",
      prepare: () => Effect.void,
      shots: [
        {
          name: "corner",
          wait: "body",
          shoot: ["body"],
          margin: 0,
          marks: [{ on: "body", label: "1" }],
        },
      ],
    },
  ]);
  expect(outcome).toHaveProperty("png");
  const { width, pixels } = decode((outcome as { png: Uint8Array }).png);
  const at = (32 * width + 32) * 4;
  const [red = 0, green = 0, blue = 0] = pixels.slice(at, at + 3);
  expect([red, green, blue]).toEqual([0xd6, 0x33, 0x6c]);
}, 180_000);
