// acme/ci, the plugin whose automation the tests start. What its body does shows as lines of
// <user>/ran, and its step waits while the file <user>/hold is there.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as Workflow from "effect/workflow/Workflow";
import { KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { Automation, AutomationApi } from "@usepico/automation/api";

const files = <A, E>(use: (fs: FileSystem.FileSystem, user: string) => Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    return yield* use(yield* FileSystem.FileSystem, yield* Paths.user);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const ran = (line: string) =>
  files((fs, user) => fs.writeFileString(`${user}/ran`, `${line}\n`, { flag: "a" }));

const released = files((fs, user) =>
  Effect.gen(function* () {
    while (yield* fs.exists(`${user}/hold`)) yield* Effect.sleep("10 millis");
  }),
);

const Check = Workflow.make("acme/ci/check", {
  payload: { repo: Schema.String },
  idempotencyKey: ({ repo }) => repo,
  success: Schema.Struct({ repo: Schema.String, tests: Schema.String }),
  error: Schema.Struct({ test: Schema.String, code: Schema.Int }),
});

const checkBody = ({ repo }: typeof Check.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* Activity.make({ name: "lock", execute: ran(`locked ${repo}`) }).pipe(
      Check.withCompensation(() =>
        Activity.make({ name: "unlock", execute: ran(`unlocked ${repo}`) }),
      ),
    );
    yield* Activity.make({
      name: "run-tests",
      execute: Effect.andThen(ran(`testing ${repo}`), released),
    });
    if (repo === "broken") return yield* Effect.fail({ test: "login", code: 7 });
    return { repo, tests: "green" };
  });

// Its result is one string: text, times times.
const Log = Workflow.make("acme/ci/log", {
  payload: { text: Schema.String, times: Schema.Int },
  idempotencyKey: ({ text }) => text,
  success: Schema.String,
});

export const ci = Plugin.define(Plugin.api("acme/ci", {}), {
  requires: [KernelApi, AutomationApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Automation.define(Check, checkBody, {
        description: "Checks a repo's head and runs its tests.",
        crons: [{ expression: "0 3 * * *", payload: () => ({ repo: "nightly" }) }],
      });
      yield* Automation.define(Log, ({ text, times }) => Effect.succeed(text.repeat(times)), {
        description: "Answers a long log.",
      });
    }),
});
