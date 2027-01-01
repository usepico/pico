import * as Effect from "effect/Effect";
import type { PluginShots } from "./define.ts";

const automation = "acme/ci/check";

const ci = {
  "package.json": JSON.stringify({
    name: "@acme/ci",
    type: "module",
    exports: { ".": "./src/index.ts" },
  }),
  "src/index.ts": `import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as Workflow from "effect/workflow/Workflow";
import { Automation, AutomationApi } from "@usepico/automation/api";
import { Plugin } from "@usepico/kernel-api";

const Check = Workflow.make("${automation}", {
  payload: { repo: Schema.String, pr: Schema.Int },
  idempotencyKey: ({ repo, pr }) => \`\${repo}#\${pr}\`,
});

export default Plugin.define(Plugin.api("acme/ci", {}), {
  requires: [AutomationApi],
  setup: () =>
    Automation.define(
      Check,
      () =>
        Effect.andThen(
          Effect.log("the checks run"),
          Activity.make({ name: "wait for checks", execute: Effect.sleep("10 minutes") }),
        ),
      {
        description: "Waits for the checks of a pull request.",
        label: ({ repo, pr }) => \`\${repo}#\${pr}\`,
      },
    ),
});
`,
};

interface Execution {
  readonly started: number;
}

export const automationUi: PluginShots = {
  plugin: "automation-ui",
  home: "own",
  size: { width: 900, height: 384 },
  toml: '[plugins."@acme/ci"]\nenabled = true\n',
  plugins: { ci },
  prepare: (scene) =>
    Effect.gen(function* () {
      yield* scene.call("pico/automation/start", {
        id: "01KDVDNA006WS0A7AS7VS1TAV1",
        automation,
        payload: { repo: "acme/shop", pr: 7 },
      });
      yield* scene.call("pico/automation/start", {
        id: "01KDVDNA006WS0A7AS7VS1TAV2",
        automation,
        payload: { repo: "acme/shop", pr: 8 },
      });
      const all = (yield* scene.call("pico/automation/list", {
        automation,
      })) as ReadonlyArray<Execution>;
      yield* scene.clock(Math.max(...all.map(({ started }) => started)) + 2 * 3_600_000 + 30_000);
    }),
  shots: [
    {
      name: "list",
      act: async (page) => {
        await page.getByRole("button", { name: "Toggle sidebar" }).click();
        await page.getByRole("menuitemradio", { name: "Automations", exact: true }).click();
        await page.getByRole("button", { name: /check/ }).click();
        await page.getByText("Last 2: none failed").waitFor();
      },
      wait: 'nav[aria-label="Automations"] button[title^="acme/shop#7"]:has-text("2h")',
      withoutScrollbars: true,
      shoot: ["body"],
    },
  ],
};
