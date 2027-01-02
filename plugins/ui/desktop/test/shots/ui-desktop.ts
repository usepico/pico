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
      // A run with no end keeps its reply on show without the footer that holds the time it was written.
      const running = (session: string, key: string, user: string, text: string) =>
        scene.call("pico/transcript/write", {
          session,
          entries: runEntries({ id: key, user, text, open: true }),
        });
      yield* running(
        left,
        "01KDVDNAZ9GMVY4WD7SY5WW0D1",
        "Where is the tax on an invoice rounded?",
        "It is rounded per line in `invoice.ts`, then summed.",
      );
      yield* running(
        right,
        "01KDVDNAZ9GMVY4WD7SY5WW0D2",
        "Add a retry to the webhook handler",
        "I will retry a failed delivery three times, with a growing pause.",
      );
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
        const tree = page.getByRole("navigation", { name: "Sessions" });
        const opener = (session: string) =>
          tree
            .getByTestId("workspaces-ui/session-row")
            .filter({ has: page.locator(`[data-session="${session}"]`) })
            .getByTestId("workspaces-ui/session-opener");
        await opener(left).click();
        await opener(right).click({ modifiers: ["ControlOrMeta"] });
        // The dock draws a tab's content in an overlay outside its Panel, so a Panel is found by its tab's title.
        const panelWith = (title: string) =>
          page
            .locator(".dv-groupview")
            .filter({ has: page.locator("[data-tab-id]").filter({ hasText: title }) });
        await panelWith("Round the invoice tax").evaluate((el) =>
          el.setAttribute("data-shot", "left"),
        );
        await panelWith("Retry the webhook").evaluate((el) =>
          el.setAttribute("data-shot", "right"),
        );
        await page
          .locator(".dv-tab")
          .filter({ has: page.locator("[data-tab-id]").filter({ hasText: "Retry the webhook" }) })
          .evaluate((el) => el.setAttribute("data-shot", "tab"));
      },
      wait: `section[aria-label="Session ${right}"]`,
      shoot: ["body"],
      margin: 0,
      marks: [
        { on: '[data-testid="ui-desktop/space-strip"]', label: "1" },
        { on: '[data-testid="ui-desktop/sidebar"]', label: "2" },
        { on: '[data-shot="left"]', label: "3" },
        { on: '[data-shot="tab"]', label: "4" },
      ],
    },
  ],
};
