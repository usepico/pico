import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { shell } from "@usepico/shell";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { firstSession, notesPart, requestsOf, runIn } from "../test/base.ts";
import {
  baseText,
  deferredPart,
  environment,
  instructionsPart,
  ledgerRule,
  places,
  platform,
  pruneRule,
  scratchPart,
  skillsPart,
  workingDirectory,
  workspacePart,
} from "../test/parts.ts";

const firstParty = [
  "pico/base",
  "pico/files-tools",
  "pico/fold",
  "pico/images",
  "pico/instructions",
  "pico/jobs",
  "pico/loop",
  "pico/models",
  "pico/pi-providers",
  "pico/profiles",
  "pico/rewind",
  "pico/scratch",
  "pico/server",
  "pico/session-tools",
  "pico/sessions",
  "pico/shell",
  "pico/skills",
  "pico/tools",
  "pico/transcript",
  "pico/workspaces",
];

const inWorkspace = Effect.gen(function* () {
  const { id } = yield* Actions.call(WorkspacesApi.actions.create, {
    name: "pico",
    projects: ["/x"],
  });
  yield* Actions.call(WorkspacesApi.actions.open, { workspace: id, session: firstSession });
});

describe("the system parts of a request with every first-party plugin on", () => {
  it.effect(
    "go in priority order: pico/base's 100, a test plugin's 150, then pico/workspaces' 150, pico/skills' 200, pico/tools' 300 with the deferred tool of that test plugin, as no first-party tool is deferred, pico/instructions' 400, pico/fold's 500, pico/fold's 600 and pico/scratch's 700",
    () =>
      Effect.gen(function* () {
        const { P, paths } = yield* places;
        const {
          sent: [system],
          statuses,
        } = yield* requestsOf(paths(), Effect.andThen(inWorkspace, runIn(P)), undefined, [
          { definition: shell, name: "shell" },
        ]);
        expect(statuses).toMatchObject(
          Object.fromEntries(firstParty.map((plugin) => [plugin, { _tag: "On" }])),
        );
        expect(system).toStrictEqual([
          baseText + environment(workingDirectory(P), platform),
          notesPart,
          workspacePart,
          skillsPart,
          deferredPart,
          instructionsPart,
          pruneRule,
          ledgerRule,
          scratchPart,
        ]);
      }).pipe(Effect.scoped),
  );
});
