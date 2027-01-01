import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { asking, failing, saying } from "../pico.ts";
import { runEntries, type PluginShots, type Scene } from "./define.ts";

const id = (n: number) => `01KDVDNA006WS0A7AS7VS1T6D${n}`;
const left = id(1);
const right = id(3);

const seen = (scene: Scene, session: string) =>
  Effect.gen(function* () {
    const { last } = (yield* scene.call("pico/transcript/read", { session, limit: 1 })) as {
      readonly last: number;
    };
    yield* scene.call("pico/unread/read", { session, through: last });
  });

export const uiDesktop: PluginShots = {
  plugin: "ui/desktop",
  home: "own",
  size: { width: 960, height: 600 },
  prepare: (scene) =>
    Effect.gen(function* () {
      const billing = yield* scene.workspace("billing");
      const docs = yield* scene.workspace("docs");
      yield* billing.create(left);
      yield* billing.create(right);
      // A run that is still going has no reply text, so the picture holds no footer with the time it was written.
      const running = (session: string, key: string, user: string) =>
        scene.call("pico/transcript/write", {
          session,
          entries: runEntries({ id: key, user, text: "", open: true }).slice(0, 2),
        });
      yield* running(left, "01KDVDNAZ9GMVY4WD7SY5WW0D1", "Where is the tax on an invoice rounded?");
      yield* running(right, "01KDVDNAZ9GMVY4WD7SY5WW0D2", "Add a retry to the webhook handler");
      yield* billing.chat(
        id(2),
        asking([{ question: "Which database?", options: [{ label: "Postgres" }] }]),
      );
      yield* docs.chat(id(4), failing("x"));
      yield* docs.chat(id(5), saying("Done"));
      const titles = [
        "Round the invoice tax",
        "Pick a database",
        "Retry the webhook",
        "Publish the release notes",
        "Draft the migration guide",
      ];
      for (const [n, title] of titles.entries())
        yield* scene.call("pico/titles/set", { session: id(n + 1), title });
      yield* seen(scene, id(5));
      yield* scene.clock((yield* Clock.currentTimeMillis) + 3.5 * 3_600_000);
    }),
  shots: [
    {
      name: "window",
      act: async (page) => {
        await page.getByRole("button", { name: /^Chat/u }).click();
        const row = (session: string) =>
          page
            .getByRole("navigation", { name: "Sessions" })
            .locator(`[title$="${session}"] > button`);
        await row(left).click();
        await row(right).click({ modifiers: ["ControlOrMeta"] });
      },
      wait: `section[aria-label="Session ${right}"]`,
      shoot: ["body"],
      margin: 0,
    },
  ],
};
