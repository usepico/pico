import * as Effect from "effect/Effect";
import { holding } from "../pico.ts";
import type { PluginShots } from "./define.ts";

const session = "01KDVDNA006WS0A7AS7VS1T9J1";
const automation = "acme/automations/check";

interface Job {
  readonly started: number;
  readonly title: string;
}

export const jobsUi: PluginShots = {
  plugin: "jobs-ui",
  home: "own",
  size: { width: 1300, height: 700 },
  toml: '[plugins."@acme/automations"]\nenabled = true\n',
  prepare: (scene) =>
    Effect.gen(function* () {
      const billing = yield* scene.workspace("billing");
      yield* billing.create(session);
      yield* scene.call("pico/titles/set", { session, title: "Prepare the release" });
      const sessions = (yield* scene.call("pico/transcript/list", {})) as ReadonlyArray<{
        readonly id: string;
        readonly cwd: string;
      }>;
      const cwd = sessions.find(({ id }) => id === session)?.cwd ?? "";
      yield* scene.call("pico/sessions/spawn", {
        prompt: holding("Review the migration"),
        cwd,
        session,
        title: "Review the migration",
      });
      yield* scene.call("pico/automation-tools/start", {
        automation,
        payload: { repo: "acme/shop", pr: 7 },
        session,
      });
      const { jobs } = (yield* scene.call("pico/jobs/list", { session })) as {
        readonly jobs: ReadonlyArray<Job>;
      };
      const latest = Math.max(...jobs.map(({ started }) => started));
      yield* scene.clock(latest + 2 * 3_600_000 + 30_000);
    }),
  shots: [
    {
      name: "tray",
      session,
      wait: 'body:has(section[aria-label="Running jobs"] button:has-text("automations/check")):has(section[aria-label="Running jobs"] button:has-text("Review the migration")):has(form:has([data-message-field]):has-text("Claude Fable 5")):has-text("2h 0m")',
      shoot: ['section[aria-label="Running jobs"]', "form:has([data-message-field])"],
    },
  ],
};
