// Runs pico/retention on a real kernel with the real pico/automation, pico/scratch, pico/settings and
// pico/transcript, on a TestClock that moves on by itself in steps of 10 ms while a script runs. Each
// plugin keeps its data under dir, so a second run on the same dir restarts on it.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { automation } from "@usepico/automation";
import { AutomationApi } from "@usepico/automation/api";
import { type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import { Actions, Decision, Hooks, KernelApi } from "@usepico/kernel-api";
import { retention } from "@usepico/retention";
import { scratch } from "@usepico/scratch";
import { seedSettings, settingsMount } from "@usepico/settings/testing";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";

export { tempDir };

export const day = 86_400_000;
export const newYear = 1_767_283_200_000;

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TT");
export const S4 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TV");

const files = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  Effect.orDie(Effect.provide(Effect.flatMap(FileSystem.FileSystem, use), BunFileSystem.layer));

export interface Options {
  // Whether pico refuses this call of an action by a plugin, as it does while it shuts down.
  readonly refuses?: (action: string, by: string) => boolean;
  // The time this run starts at.
  readonly at?: number;
  // The settings the home has saved before this run.
  readonly settings?: Readonly<Record<string, Schema.Json>>;
}

// The clock stands still until the script runs, since the kernel ends a plugin whose setup takes over a
// second of it. Reading the disk lets the work under way get on.
const ticking = <A, E, R>(run: (begun: Effect.Effect<void>) => Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    let isBegun = false;
    const look = files((fs) => fs.exists("/"));
    const tick = Effect.andThen(
      look,
      Effect.suspend(() => (isBegun ? TestClock.adjust("10 millis") : Effect.void)),
    );
    return yield* Effect.raceFirst(run(Effect.sync(() => (isBegun = true))), Effect.forever(tick));
  });

export const pico = <A>(
  dir: string,
  script: Script<A>,
  { at = newYear, settings = {}, refuses = () => false }: Options = {},
) =>
  Effect.gen(function* () {
    yield* seedSettings(`${dir}/settings`, settings);
    yield* TestClock.setTime(at);
    return yield* ticking((begun) =>
      withKernel(
        [
          ["transcript", transcript],
          settingsMount,
          ["automation", automation],
          ["scratch", scratch],
          ["retention", retention],
        ],
        Effect.andThen(begun, script),
        {
          dir,
          handlers: Hooks.on(
            KernelApi.hooks["action-call"],
            (value) =>
              Effect.succeed(
                value.decision._tag === "Continue" && refuses(value.call.action, value.call.by)
                  ? { call: value.call, decision: Decision.block("pico is shutting down") }
                  : value,
              ),
            { stage: "extend" },
          ),
        },
      ),
    );
  });

// An ULID made at a time.
export const idAt = (time: number, n: number) => {
  let rest = time;
  let head = "";
  for (let digit = 0; digit < 10; digit++) {
    head = `${"0123456789ABCDEFGHJKMNPQRSTVWXYZ".charAt(rest % 32)}${head}`;
    rest = Math.floor(rest / 32);
  }
  return `${head}6WS0A7AS7VS1T${String(n).padStart(3, "0")}`;
};

export const start = (id: string, automationName: string, payload: Schema.Json) =>
  Actions.call(AutomationApi.actions.start, { id, automation: automationName, payload });

// How an execution ended: its status and result, once it has.
export const ended = (execution: string) =>
  Effect.gen(function* () {
    while (true) {
      const answer = yield* Actions.call(AutomationApi.actions.wait, { execution, timeout: 60 });
      if (answer._tag === "Ended") return answer;
    }
  });

export const executionIds = (dir: string) =>
  Effect.sync(() => {
    const database = new Database(`${dir}/automation/automation.db`, { readonly: true });
    const rows = database.query<{ readonly id: string }, []>("SELECT id FROM executions").all();
    database.close();
    return rows.map(({ id }) => id).toSorted((a, b) => a.localeCompare(b));
  });

// Writes SQL into the automation database, as a test that ages what the database holds.
export const sql = (dir: string, statement: string) =>
  Effect.sync(() => {
    const database = new Database(`${dir}/automation/automation.db`);
    database.run(statement);
    database.close();
  });

export const archived = (session: SessionId, isArchived = true) =>
  Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [{ kind: "archive", data: { archived: isArchived } }],
  });

export const session = (id: SessionId) =>
  Actions.call(TranscriptApi.actions.create, { id, cwd: "/w" });

export const scratchDirectories = (dir: string) =>
  files((fs) =>
    Effect.map(
      Effect.catchReason(fs.readDirectory(`${dir}/scratch`), "PlatformError", "NotFound", () =>
        Effect.succeed([]),
      ),
      (names) => names.toSorted((a, b) => a.localeCompare(b)),
    ),
  );

export const putScratch = (dir: string, id: SessionId) =>
  files((fs) =>
    Effect.andThen(
      fs.makeDirectory(`${dir}/scratch/${id}`, { recursive: true }),
      fs.writeFileString(`${dir}/scratch/${id}/file`, id),
    ),
  );

export const sessionKept = (id: SessionId) =>
  Actions.call(TranscriptApi.actions.session, { session: id });
