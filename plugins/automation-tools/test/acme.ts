// acme/ci, the plugin whose automation the tests start. What its body does shows as lines of
// <user>/ran. A step waits while the file <user>/hold is there, and what undoes or cleans up a step
// while <user>/hold-<what it does> is.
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

const released = (file: string) =>
  files((fs, user) =>
    Effect.gen(function* () {
      while (yield* fs.exists(`${user}/${file}`)) yield* Effect.sleep("10 millis");
    }),
  );

const keyOf = ({ repo }: { readonly repo: string }) => repo;

const Check = Workflow.make("acme/ci/check", {
  payload: { repo: Schema.String },
  idempotencyKey: keyOf,
  success: Schema.Struct({ repo: Schema.String, tests: Schema.String }),
  error: Schema.Struct({ test: Schema.String, code: Schema.Int }),
});

const checkBody = ({ repo }: typeof Check.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* Activity.make({ name: "lock", execute: ran(`locked ${repo}`) }).pipe(
      Check.withCompensation(() =>
        Activity.make({
          name: "unlock",
          execute: Effect.andThen(released("hold-unlock"), ran(`unlocked ${repo}`)),
        }),
      ),
    );
    yield* Activity.make({
      name: "run-tests",
      execute: Effect.andThen(ran(`testing ${repo}`), released("hold")),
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

const repoOnly = { payload: { repo: Schema.String }, idempotencyKey: keyOf };

// Its step runs in the one slot of the group merges.
const Merge = Workflow.make("acme/ci/merge", repoOnly);

const mergeBody = ({ repo }: typeof Merge.payloadSchema.Type) =>
  Automation.slot(
    "turn",
    { group: "merges" },
    Activity.make({
      name: "merge",
      execute: Effect.andThen(ran(`merging ${repo}`), released("hold")),
    }),
  );

// Checks <repo>-child in a child beside a step that cleans up when it is cut.
const Ship = Workflow.make("acme/ci/ship", repoOnly);

const shipBody = ({ repo }: typeof Ship.payloadSchema.Type) =>
  Effect.all(
    [
      Effect.orDie(Check.execute({ repo: `${repo}-child` })),
      Activity.make({
        name: "upload",
        execute: Effect.andThen(ran(`uploading ${repo}`), released("hold")).pipe(
          Effect.onInterrupt(() =>
            Effect.andThen(released("hold-cleanup"), ran(`cleaned up ${repo}`)),
          ),
        ),
      }),
    ],
    { concurrency: "unbounded", discard: true },
  );

export const ci = Plugin.define(Plugin.api("acme/ci", {}), {
  requires: [KernelApi, AutomationApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Automation.define(Check, checkBody, {
        description: "Checks a repo's head and runs its tests.",
        crons: () =>
          Effect.succeed([{ expression: "0 3 * * *", payload: () => ({ repo: "nightly" }) }]),
      });
      yield* Automation.define(Log, ({ text, times }) => Effect.succeed(text.repeat(times)), {
        description: "Answers a long log.",
      });
      yield* Automation.define(Merge, mergeBody, {
        description: "Merges a repo in its turn.",
        cronsOn: false,
        crons: () =>
          Effect.succeed([{ expression: "30 4 * * *", payload: () => ({ repo: "weekly" }) }]),
      });
      yield* Automation.define(Ship, shipBody, {
        description: "Uploads a repo while its tests run.",
        crons: () => Effect.never,
      });
    }),
});
