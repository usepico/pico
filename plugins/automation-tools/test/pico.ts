// Runs pico/automation-tools on a real kernel with the real pico/transcript, pico/loop, pico/tools,
// pico/jobs and pico/automation, beside acme/ci, a pico/models double and a test plugin that runs the
// test's script.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Database } from "bun:sqlite";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import type * as Kernel from "@usepico/kernel";
import { type Script, withKernel } from "@usepico/kernel/testing";
import { type Call, Actions } from "@usepico/kernel-api";
import { automation } from "@usepico/automation";
import { settingsMount } from "@usepico/settings/testing";
import { AutomationApi } from "@usepico/automation/api";
import { automationTools } from "@usepico/automation-tools";
import { jobs } from "@usepico/jobs";
import { JobsApi } from "@usepico/jobs/api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi, ToolResult } from "@usepico/loop/api";
import { readAll, toolResults, until } from "@usepico/loop/testing";
import { calls, fable, type ReplyInput, scriptedModels, text } from "@usepico/models/testing";
import { tools } from "@usepico/tools";
import { transcript } from "@usepico/transcript";
import { type Entry, SessionId } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { ci } from "./acme.ts";

export { tempDir } from "@usepico/kernel/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");

type Definition = Kernel.Enabled["definition"];

export interface Options {
  readonly off?: ReadonlyArray<"ci" | "automation-tools">;
  readonly automation?: Definition;
  readonly jobs?: Definition;
  readonly more?: ReadonlyArray<readonly [string, Definition]>;
}

// A message such as `automation_list {}` has the model call that tool; it answers anything else, such
// as a notice, with ok.
const answerTo = ({ messages }: ReplyInput) => {
  const said = messages.at(-1);
  const part = said?.role === "user" ? said.parts[0] : undefined;
  const asked = part?.type === "text" ? /^(\w+) (\{.*\})$/su.exec(part.text) : null;
  return asked === null
    ? text("ok")
    : calls("tool_run", { name: asked[1] ?? "", args: JSON.parse(asked[2] ?? "") });
};

// Starts a kernel on dir, runs script once every plugin is up, and stops the kernel when the script
// ends, as the daemon stops. A second call starts pico again on the same dir.
export const livePico = <A>(
  dir: string,
  script: Script<A>,
  {
    off = [],
    automation: ownAutomation = automation,
    jobs: ownJobs = jobs,
    more = [],
  }: Options = {},
) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    const all: ReadonlyArray<readonly [string, Definition]> = [
      ["transcript", transcript],
      ["models", models.definition],
      ["loop", loop],
      ["tools", tools],
      ["jobs", ownJobs],
      settingsMount,
      ["automation", ownAutomation],
      ["ci", ci],
      ["automation-tools", automationTools],
      ...more,
    ];
    yield* files((fs) => fs.makeDirectory(`${dir}/user`, { recursive: true }));
    return yield* withKernel(
      all.filter(([name]) => !off.some((each) => each === name)),
      Effect.andThen(
        Effect.forkScoped(
          Effect.forever(
            Effect.flatMap(Queue.take(models.requests), ({ input, answer }) =>
              Deferred.succeed(answer, answerTo(input)),
            ),
          ),
        ),
        script,
      ),
      { dir },
    );
  });

const newYear = 1_767_283_200_000;

// The same on a TestClock. It stands still while any pico() on it sets its plugins up, since the
// kernel ends a plugin whose setup takes over a second of it, and then moves until the script has
// ended and the kernel has stopped. Reading the disk lets the work under way get on.
const settingUp = new WeakMap<object, number>();

export const pico = <A>(dir: string, script: Script<A>, options: Options = {}) =>
  Effect.gen(function* () {
    const clock = yield* TestClock.testClockWith(Effect.succeed);
    const count = (by: number) => settingUp.set(clock, (settingUp.get(clock) ?? 0) + by);
    let counted = true;
    const begun = Effect.sync(() => {
      if (counted) count(-1);
      counted = false;
    });
    count(1);
    return yield* ticking(
      clock,
      Effect.ensuring(livePico(dir, Effect.andThen(begun, script), options), begun),
    );
  });

const ticking = <A, E, R>(clock: TestClock.TestClock, run: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    if (clock.currentTimeMillisUnsafe() < newYear) yield* TestClock.setTime(newYear);
    const look = files((fs) => fs.exists("/"));
    const tick = Effect.andThen(
      look,
      Effect.suspend(() =>
        (settingUp.get(clock) ?? 0) > 0 ? Effect.void : TestClock.adjust("10 millis"),
      ),
    );
    // Effect numbers its messages by the millisecond, from 0 in each process.
    yield* Effect.andThen(look, TestClock.adjust("10 millis"));
    return yield* Effect.raceFirst(run, Effect.forever(tick));
  });

export const create = (session: SessionId = S1) =>
  Actions.call(LoopApi.actions.create, { id: session, cwd: "/tmp/w", model: fable });

export const say = (said: string, session: SessionId = S1) =>
  Effect.flatMap(newUlid, (id) =>
    Actions.call(LoopApi.actions.send, { session, id: InputId.make(id), text: said }),
  );

const encoded = Schema.encodeEffect(Schema.fromJsonString(Schema.Json));

const ToolText = Schema.Struct({ failed: ToolResult.fields.failed, text: Schema.String });

// Has the session's model call a tool, and answers what it read.
export const use = (tool: string, args: Schema.JsonObject = {}, session: SessionId = S1) =>
  Effect.gen(function* () {
    const before = toolResults(yield* readAll(session)).length;
    yield* say(`${tool} ${yield* Effect.orDie(encoded(args))}`, session);
    const entries = yield* until(session, (all) => toolResults(all).length > before);
    const { failed, text: read } = yield* Effect.orDie(
      Schema.decodeUnknownEffect(ToolText)(toolResults(entries).at(-1)),
    );
    return { failed, text: read };
  });

const Notice = Schema.Struct({ text: Schema.String, notice: Schema.Literal(true) });
const isNotice = Schema.is(Notice);

const noticesIn = (entries: ReadonlyArray<Entry>) =>
  entries.flatMap(({ kind, data }) => (kind === "input" && isNotice(data) ? [data.text] : []));

export const notices = (session: SessionId = S1) => Effect.map(readAll(session), noticesIn);

export const noticed = (session: SessionId = S1) =>
  Effect.map(
    until(session, (all) => noticesIn(all).length > 0),
    noticesIn,
  );

export const jobStates = (session: SessionId = S1) =>
  Effect.map(Actions.call(JobsApi.actions.list, { session }), (list) =>
    list.jobs.map(({ id, title, state }) => ({ id, title, state })),
  );

export const executions = Effect.map(Actions.call(AutomationApi.actions.list, {}), (all) =>
  all.map(({ id, automation: name, status }) => ({ id, automation: name, status })),
);

// The id a started execution shares with its job, as the tool's text names it.
export const idIn = (said: string) => /[0-7][0-9A-HJKMNP-TV-Z]{25}/u.exec(said)?.[0] ?? "";

const files = <A, E>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E>) =>
  Effect.orDie(Effect.provide(Effect.flatMap(FileSystem.FileSystem, use), BunFileSystem.layer));

export const hold = (dir: string, file = "hold") =>
  files((fs) =>
    Effect.andThen(
      fs.makeDirectory(`${dir}/user`, { recursive: true }),
      fs.writeFileString(`${dir}/user/${file}`, ""),
    ),
  );
export const release = (dir: string, file = "hold") =>
  files((fs) => fs.remove(`${dir}/user/${file}`));

export const ran = (dir: string) =>
  files((fs) =>
    Effect.gen(function* () {
      if (!(yield* fs.exists(`${dir}/user/ran`))) return [];
      return (yield* fs.readFileString(`${dir}/user/ran`)).trimEnd().split("\n");
    }),
  );

// Looks every 10 ms until holds answers true.
const eventually = <E, R>(holds: Effect.Effect<boolean, E, R>) =>
  Effect.gen(function* () {
    while (!(yield* holds)) yield* Effect.sleep("10 millis");
  });

export const did = (dir: string, line: string) =>
  eventually(Effect.map(ran(dir), (lines) => lines.includes(line)));

export const testing = (dir: string, repo: string) => did(dir, `testing ${repo}`);

// Time for what should not happen to happen, on the clock of pico().
export const quiet = Effect.sleep("2 seconds");

const query = (file: string, statement: string) =>
  Effect.sync(() => {
    const database = new Database(file);
    const rows = database.query(statement).all();
    database.close();
    return rows;
  });

// pico/automation-tools removes the row of a start last, so nothing more happens for it after that.
export const settled = (dir: string) =>
  eventually(
    Effect.map(
      query(`${dir}/automation-tools/automation-tools.db`, "SELECT id FROM starts"),
      (rows) => rows.length === 0,
    ),
  );

export const executionOver = (dir: string) =>
  eventually(
    Effect.map(
      query(
        `${dir}/automation/automation.db`,
        "SELECT id FROM executions WHERE status = 'running'",
      ),
      (rows) => rows.length === 0,
    ),
  );

// Holds the write lock of pico/automation-tools' database, as another process would, until one write
// has failed on it. A write waits 5 s for the lock and stops this whole process meanwhile, so the
// first look after 4 s comes once it has failed.
export const busy = (dir: string) =>
  Effect.gen(function* () {
    const database = new Database(`${dir}/automation-tools/automation-tools.db`);
    database.run("BEGIN IMMEDIATE");
    const locked = performance.now();
    yield* Effect.forkDetach(
      Effect.andThen(
        eventually(Effect.sync(() => performance.now() - locked > 4000)),
        Effect.sync(() => {
          database.run("ROLLBACK");
          database.close();
        }),
      ),
    );
  });

export const missCrons = (dir: string) =>
  query(`${dir}/automation/automation.db`, "UPDATE crons SET due = 0");

type Handler = (input: never, call: Call) => Effect.Effect<unknown, unknown>;

// A plugin whose action does something around its own work.
export const around = (
  definition: Definition,
  action: string,
  wrap: (run: Effect.Effect<unknown, unknown>) => Effect.Effect<unknown, unknown>,
): Definition => ({
  ...definition,
  setup: () =>
    Effect.map(definition.setup(), (result) => {
      const handlers = result as Readonly<Record<string, { readonly run: Handler }>>;
      const own = handlers[action];
      if (own === undefined) throw new Error(`${definition.api.name} has no action ${action}`);
      const run: Handler = (input, call) => wrap(own.run(input, call));
      return { ...handlers, [action]: { ...own, run } };
    }),
});
