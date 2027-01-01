import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { expect, it } from "vitest";
import { BuiltApp } from "../test/electron.ts";
import { FirstParty, saying } from "../test/pico.ts";
import { ask } from "../test/shots/ask.ts";
import { composerUi } from "../test/shots/composer-ui.ts";
import type { PluginShots, Shot } from "../test/shots/define.ts";
import { decode } from "../test/shots/png.ts";
import { takeShots } from "../test/shots/take.ts";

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
          name: "broken",
          session: card.session,
          wait: "[data-ask-card]",
          shoot: ["[data-ask-card]"],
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
  const alone = await takeRun([composerUi]);
  const outcomes = await takeRun([
    {
      plugin: "messy",
      prepare: (scene) =>
        Effect.andThen(scene.file("src/billing.t-example.ts", "export {};\n"), Effect.die("no")),
      shots: [ask.shots[0] as Shot],
    },
    composerUi,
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
