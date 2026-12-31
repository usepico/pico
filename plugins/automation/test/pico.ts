// Runs pico/automation on a real kernel with acme/tests and acme/ci. A call goes through a plugin of
// its own, so it reaches the actions the way any plugin's call does.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { Database } from "bun:sqlite";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Exit from "effect/Exit";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as KernelLayer from "@usepico/kernel";
import {
  type ActionFailed,
  Hooks,
  Kernel,
  KernelApi,
  type Outcome,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { automation } from "@usepico/automation";
import { settings } from "@usepico/settings";
import { seedSettings } from "@usepico/settings/testing";
import { AutomationApi, type Execution } from "@usepico/automation/api";
import { ci, type CiOptions, tests } from "./acme.ts";
import { scheduled } from "./scheduled.ts";
import { handClock } from "./hand-clock.ts";

export type Call = (action: string, input: Schema.Json) => Effect.Effect<Outcome>;

export type Subscribe = (
  action: string,
  input: Schema.Json,
) => Effect.Effect<Stream.Stream<Schema.Json, ActionFailed>, ActionFailed, Scope.Scope>;

// What a reader of a stream has been given so far, which it takes as it comes, and how to close it.
export interface Reader {
  readonly items: Array<Schema.Json>;
  readonly close: Effect.Effect<void>;
  readonly isOpen: () => boolean;
}

const readerOf =
  (subscribe: Subscribe) =>
  (action: string, input: Schema.Json): Effect.Effect<Reader> =>
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const items: Array<Schema.Json> = [];
      const stream = yield* subscribe(action, input).pipe(Scope.provide(scope), Effect.orDie);
      let open = true;
      yield* Stream.runForEach(stream, (item) => Effect.sync(() => items.push(item))).pipe(
        Effect.ensuring(Effect.sync(() => (open = false))),
        Effect.forkIn(scope),
      );
      return { items, close: Scope.close(scope, Exit.void), isOpen: () => open };
    });

export const CallRequest = Schema.fromJsonString(
  Schema.Struct({ action: Schema.String, input: Schema.Json }),
);

const newYear = 1_767_283_200_000;

// A ULID of a time for the nth execution a test starts.
export const idAt = (at: number, n: number) => {
  let time = at;
  let head = "";
  for (let digit = 0; digit < 10; digit++) {
    head = `${"0123456789ABCDEFGHJKMNPQRSTVWXYZ".charAt(time % 32)}${head}`;
    time = Math.floor(time / 32);
  }
  return `${head}6WS0A7AS7VS1T${String(n).padStart(3, "0")}`;
};

export const nth = (n: number) => idAt(newYear, n);

export interface PicoOptions extends CiOptions {
  readonly off?: ReadonlyArray<"tests" | "ci" | "scheduled">;
  // Adds acme/scheduled, whose crons come from its settings.
  readonly withScheduled?: boolean;
  // The settings of pico/automation.
  readonly groups?: Readonly<Record<string, number>>;
  // What acme/odd appends to the value of the define hook, past the types.
  readonly odd?: unknown;
  // How many handlers acme/odd adds that never answer.
  readonly stuck?: number;
}

const files = <A, E, R>(use: (fs: FileSystem.FileSystem) => Effect.Effect<A, E, R>) =>
  Effect.orDie(Effect.provide(Effect.flatMap(FileSystem.FileSystem, use), BunFileSystem.layer));

const { automations, start, get, list, wait, log, interrupt, prune } = AutomationApi.actions;
const setCrons = AutomationApi.actions["set-crons"];

// What a test asks pico/automation, over any way to call an action, and what the bodies traced. A
// wait looks again after each tick.
export const clientOf = (dir: string, call: Call, tick: Effect.Effect<void>) => {
  const asked =
    <D extends (typeof AutomationApi.actions)[keyof typeof AutomationApi.actions]>(action: D) =>
    (input: D["input"]["Encoded"]): Effect.Effect<D["output"]["Type"]> =>
      Effect.flatMap(call(action.name, input), (outcome) =>
        outcome._tag === "Success"
          ? Effect.orDie(Schema.decodeUnknownEffect(action.output)(outcome.output))
          : Effect.die(new Error(`${action.name} ${outcome.code}: ${outcome.message}`)),
      );
  const execution = (id: string) =>
    Effect.flatMap(asked(get)({ execution: id }), (found) =>
      found === null ? Effect.die(new Error(`no execution ${id}`)) : Effect.succeed(found),
    );
  const ended: (id: string) => Effect.Effect<Execution> = (id) =>
    Effect.flatMap(asked(get)({ execution: id }), (found) =>
      found === null || found.ended === null
        ? Effect.andThen(tick, ended(id))
        : Effect.succeed(found),
    );
  return {
    call,
    automations: asked(automations)({}),
    setCrons: (automation: string, on: boolean) => asked(setCrons)({ automation, on }),
    start: (id: string, automation: string, payload: Schema.Json) =>
      asked(start)({ id, automation, payload }),
    execution,
    ended,
    // Answers once the execution waits for a slot or holds one.
    slotted: (id: string, state: Execution["slots"][number]["state"]) =>
      Effect.repeat(Effect.tap(execution(id), tick), {
        until: ({ slots }) => slots.some((slot) => slot.state === state),
      }),
    list: asked(list),
    wait: (id: string, timeout: number) => asked(wait)({ execution: id, timeout }),
    found: (id: string) => asked(get)({ execution: id }),
    linesOf: (id: string, page: { readonly after?: number; readonly limit?: number } = {}) =>
      asked(log)({ execution: id, ...page }),
    childOf: (parent: string) =>
      Effect.flatMap(asked(list)({}), (all) => {
        const child = all.find((each) => each.parent === parent);
        return child === undefined
          ? Effect.die(new Error(`${parent} started no child`))
          : Effect.succeed(child.id);
      }),
    interrupt: (id: string) => asked(interrupt)({ execution: id }),
    ...traceIn(dir, tick),
  };
};

export type Client = ReturnType<typeof clientOf>;

interface Hands {
  readonly now: () => number;
  readonly moveTo: (to: number) => Effect.Effect<void>;
  readonly quiet: Effect.Effect<void>;
}

// What a call of prune answers, with the clock moved on in steps of 5 s until it does, as prune waits first.
export const prunedOutcome = (its: Hands, client: Client, days: number) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkChild(client.call(prune.name, { olderThanDays: days }));
    while (fiber.pollUnsafe() === undefined) {
      yield* its.moveTo(its.now() + 5000);
      yield* its.quiet;
    }
    return yield* Fiber.join(fiber);
  });

// How many executions a call of prune deleted.
export const pruned = (its: Hands, client: Client, days: number) =>
  Effect.flatMap(prunedOutcome(its, client, days), (outcome) =>
    outcome._tag === "Success"
      ? Effect.map(
          Effect.orDie(Schema.decodeUnknownEffect(prune.output)(outcome.output)),
          ({ deleted }) => deleted,
        )
      : Effect.die(new Error(`${prune.name} ${outcome.code}: ${outcome.message}`)),
  );

const traceIn = (dir: string, tick: Effect.Effect<void>) => {
  const lines = files((fs) =>
    Effect.gen(function* () {
      if (!(yield* fs.exists(`${dir}/trace`))) return [];
      const text = yield* fs.readFileString(`${dir}/trace`);
      return text
        .trimEnd()
        .split("\n")
        .map((line) => ({ at: Number(line.split(" ", 1)[0]), did: line.replace(/^\d+ /u, "") }));
    }),
  );
  const did = Effect.map(lines, (all) => all.map((line) => line.did));
  const until: (line: string) => Effect.Effect<void> = (line) =>
    Effect.flatMap(did, (all) =>
      all.includes(line) ? Effect.void : Effect.andThen(tick, until(line)),
    );
  // Answers once the cleanup of the step waits for its release.
  const cleaning = (step: string): Effect.Effect<void> =>
    Effect.flatMap(
      files((fs) => fs.exists(`${dir}/cleaning-${step}`)),
      (is) => (is ? Effect.void : Effect.andThen(tick, cleaning(step))),
    );
  return {
    lines,
    did,
    until,
    hold: (step: string) => files((fs) => fs.writeFileString(`${dir}/hold-${step}`, "")),
    release: (step: string) => files((fs) => fs.remove(`${dir}/hold-${step}`)),
    cleaning,
  };
};

export const sqlIn = (dir: string) => (statement: string) =>
  Effect.sync(() => {
    const database = new Database(`${dir}/automation/automation.db`);
    database.run(statement);
    database.close();
  });

type Row = Readonly<Record<string, unknown>>;

const queryIn = (dir: string) => (query: string) =>
  Effect.sync(() => {
    const database = new Database(`${dir}/automation/automation.db`, { readonly: true });
    const rows = database.query<Row, []>(query).all();
    database.close();
    return rows;
  });

// How many rows of each table of automation.db hold the text, in any column. A reply names only its
// message, by a number, so it counts with that.
const rowsIn = (dir: string) => (text: string) =>
  Effect.gen(function* () {
    const query = queryIn(dir);
    const counts: Record<string, unknown> = {};
    for (const { name } of yield* query("SELECT name FROM sqlite_master WHERE type = 'table'")) {
      const columns = yield* query(`SELECT name FROM pragma_table_info('${String(name)}')`);
      const holds = columns.map((column) => `instr("${String(column["name"])}", '${text}') > 0`);
      const where =
        name === "cluster_replies"
          ? `request_id IN (SELECT id FROM cluster_messages WHERE entity_id = '${text}')`
          : holds.join(" OR ");
      const [row] = yield* query(`SELECT count(*) AS count FROM "${String(name)}" WHERE ${where}`);
      if (row !== undefined && row["count"] !== 0) counts[String(name)] = row["count"];
    }
    return counts;
  });

export const tempDir = files((fs) => fs.makeTempDirectoryScoped({ prefix: "pico-automation-" }));

type Services = Kernel | Uses<typeof KernelApi.name>;

export const booted = (
  dir: string,
  { off = [], groups = {}, odd, stuck = 0, withScheduled = false, ...options }: PicoOptions = {},
  setupsDone: Effect.Effect<void> = Effect.void,
) =>
  Effect.gen(function* () {
    const ready = yield* Deferred.make<Context.Context<Services>>();
    const caller = Plugin.define(Plugin.api("acme/caller", {}), {
      requires: [KernelApi],
      setup: () =>
        Effect.andThen(
          Hooks.on(KernelApi.hooks["start-check"], (checked) => Effect.as(setupsDone, checked), {
            stage: "extend",
          }),
          Hooks.on(
            KernelApi.hooks.started,
            () => Effect.flatMap(Effect.context<Services>(), (own) => Deferred.succeed(ready, own)),
            { stage: "extend" },
          ),
        ),
    });
    const strange = Plugin.define(Plugin.api("acme/odd", {}), {
      requires: [AutomationApi],
      setup: () =>
        Effect.gen(function* () {
          const add = (more: Effect.Effect<ReadonlyArray<unknown>>) =>
            Hooks.on(
              AutomationApi.hooks.define,
              (all) => Effect.map(more, (own) => [...all, ...(own as typeof all)]),
              { stage: "extend" },
            );
          yield* add(Effect.succeed(odd === undefined ? [] : [odd]));
          // The kernel ends each after 10 s.
          for (let n = 0; n < stuck; n++) yield* add(Effect.never);
        }),
    });
    yield* seedSettings(`${dir}/settings`, {
      "pico/automation/groups": groups,
    });
    const all = {
      settings,
      automation,
      tests,
      odd: strange,
      ci: ci(options),
      ...(withScheduled ? { scheduled } : {}),
      caller,
    };
    const plugins = yield* Effect.forEach(
      Object.entries(all).filter(([name]) => !off.some((each) => each === name)),
      ([name, definition]) =>
        files((fs) =>
          Effect.as(fs.makeDirectory(`${dir}/${name}`, { recursive: true }), {
            definition,
            paths: { data: `${dir}/${name}`, user: dir, homedir: dir },
          }),
        ),
    );
    yield* Layer.build(KernelLayer.layer({ plugins }));
    const own = yield* Deferred.await(ready);
    const call: Call = (action, input) => Effect.provideContext(Kernel.call(action, input), own);
    const subscribe: Subscribe = (action, input) =>
      Effect.provideContext(Kernel.subscribe(action, input), own);
    return { call, subscribe };
  });

const asleepIn = (dir: string, now: () => number, tick: Effect.Effect<void>) => {
  const asleep: Effect.Effect<void> = Effect.flatMap(
    Effect.suspend(() =>
      queryIn(dir)(
        `SELECT count(*) AS count FROM cluster_messages
         WHERE entity_type = 'Workflow/-/DurableClock' AND json_extract(payload, '$.wakeUp') > ${now()}`,
      ),
    ),
    ([row]) => (row?.["count"] === 0 ? Effect.andThen(tick, asleep) : Effect.void),
  );
  return asleep;
};

const waitFor = (tick: Effect.Effect<void>, holds: () => boolean): Effect.Effect<void> =>
  Effect.suspend(() => (holds() ? Effect.void : Effect.andThen(tick, waitFor(tick, holds))));

// A directory to run pico on, one after another, on a clock the test moves.
export const world = (from = newYear) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const { clock, moveTo, now, sleeping, sleepsAsked } = handClock(from);
    // The kernel ends a plugin whose setup takes over a second of its clock, so the clock stands
    // still while pico sets its plugins up. Reading the disk lets the work under way get on.
    let settingUp = false;
    const pass = (millis: number) =>
      Effect.andThen(
        files((fs) => fs.exists(dir)),
        Effect.suspend(() => (settingUp ? Effect.void : moveTo(now() + millis))),
      );
    const tick = pass(10);
    return {
      now,
      moveTo,
      sleeping,
      // Time for what should not happen to happen.
      quiet: Effect.repeat(tick, { times: 30 }),
      tick,
      // Answers once the state holds: wait on what has to have happened, such as the items a reader
      // was given, and use quiet only for what should not happen.
      waitFor: (holds: () => boolean): Effect.Effect<void> => waitFor(tick, holds),
      // Effect wakes a body's sleep from the database, so sleeping() does not show it. A clock moved
      // before the sleep is saved wakes it too late.
      untilAsleep: asleepIn(dir, now, tick),
      // Read before the call that makes the sleeps. Answers once a sleep of each length in
      // milliseconds has been asked for since then, so timers pico keeps for itself never count.
      newSleeps: (...lengths: number[]): Effect.Effect<void> => {
        const since = sleepsAsked();
        return waitFor(tick, () => lengths.every((length) => since(length) > 0));
      },
      sql: sqlIn(dir),
      query: queryIn(dir),
      rows: rowsIn(dir),
      // Answers once the engine and the crons run, and runs until its scope closes.
      pico: (options: PicoOptions = {}) =>
        Effect.gen(function* () {
          // Effect numbers its messages by the millisecond, from 0 in each process.
          yield* tick;
          const scope = yield* Scope.make();
          yield* Effect.addFinalizer((exit) =>
            Effect.raceFirst(
              Scope.close(scope, exit),
              Effect.interruptible(Effect.forever(pass(100))),
            ),
          );
          settingUp = true;
          const { call, subscribe } = yield* booted(
            dir,
            options,
            Effect.sync(() => {
              settingUp = false;
            }),
          ).pipe(
            Scope.provide(scope),
            Effect.provideService(Clock.Clock, clock),
            Effect.ensuring(
              Effect.sync(() => {
                settingUp = false;
              }),
            ),
          );
          const client = { ...clientOf(dir, call, tick), reader: readerOf(subscribe) };
          yield* Effect.repeat(
            call(start.name, { id: nth(0), automation: "acme/ci/none", payload: {} }),
            { until: ({ _tag }) => _tag === "Success" },
          );
          return client;
        }),
    };
  });
