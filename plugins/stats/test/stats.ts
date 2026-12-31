// Runs pico/stats on a real kernel with the real pico/transcript, pico/loop and pico/completion, beside a
// pico/models double whose requests wait until the test answers them. A home is one boot in a directory
// that survives to the next boot, so a test can turn pico/stats on and restart.
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { completion } from "@usepico/completion";
import { CompletionApi } from "@usepico/completion/api";
import { type KernelOptions, type Mounted, type Script, withKernel } from "@usepico/kernel/testing";
import { ActionFailed, Actions, Hooks, Plugin, type Uses } from "@usepico/kernel-api";
import { jobs } from "@usepico/jobs";
import { loop } from "@usepico/loop";
import { sessions } from "@usepico/sessions";
import { tools } from "@usepico/tools";
import { InputId, LoopApi } from "@usepico/loop/api";
import { readAll, runEnds, until } from "@usepico/loop/testing";
import type { Reply } from "@usepico/models/api";
import { answer, fable, type ReplyOutput, scriptedModels, text } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { stats } from "@usepico/stats";
import { readRequests, readTools, StatsApi, type RequestRecord } from "@usepico/stats/api";

export { tempDir, untilSleeping } from "@usepico/kernel/testing";
export { fable, scriptedModels } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS2T4TR");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");

export const used = (input: number, output = 5, cacheRead = 0, cacheWrite = 0) => ({
  input,
  output,
  cacheRead,
  cacheWrite,
});

export const costing = (counts: Reply["usage"], cost: number) => ({ ...counts, cost });

export const replyUsing = (counts: Reply["usage"]): Reply => ({ ...text("ok"), usage: counts });

export type Models = Effect.Success<typeof scriptedModels>;

export interface Home {
  readonly dir: string;
  readonly models: Models;
  readonly stats?: boolean;
  readonly completion?: boolean;
  readonly sources?: ReadonlyArray<Mounted>;
  readonly handlers?: KernelOptions["handlers"];
}

export const boot = <A>(home: Home, script: Script<A>) =>
  withKernel(
    [
      ["transcript", transcript],
      ["models", home.models.definition],
      ["loop", loop],
      ...(home.completion === false ? [] : ([["completion", completion]] as const)),
      ...(home.stats === false ? [] : ([["stats", stats]] as const)),
      ...(home.sources ?? []),
    ],
    script,
    { dir: home.dir, ...(home.handlers === undefined ? {} : { handlers: home.handlers }) },
  );

export const transient: ReplyOutput = {
  _tag: "Error",
  model: fable,
  error: { _tag: "Transient", message: "429 Too Many Requests", after: 1000 },
};

export const sessionsMounts: ReadonlyArray<Mounted> = [
  ["tools", tools],
  ["jobs", jobs],
  ["sessions", sessions],
];

const database = (dir: string) => new Database(`${dir}/stats/stats.db`, { readonly: true });

export const rowsOf = (dir: string, query: string) => {
  const db = database(dir);
  try {
    return db.query(query).all() as Array<Record<string, unknown>>;
  } finally {
    db.close();
  }
};

// The sessions stream persists a deletion in the background, so a test that reads the database file
// right after a delete waits for it.
export const eventually = (dir: string, query: string, count: number) =>
  Effect.gen(function* () {
    for (let tries = 0; tries < 100_000; tries += 1) {
      if (rowsOf(dir, query).length === count) return;
      yield* Effect.promise(() => new Promise<void>((resolve) => setImmediate(resolve)));
    }
    return yield* Effect.die(`${query} never answered ${count} rows`);
  });

export const create = (session = S1, cwd = "/work/one") =>
  Actions.call(LoopApi.actions.create, { id: session, cwd, model: fable });

// One reply of the session's model, answered with these counts: sends a message, answers the request and
// waits for the run to end.
export const chatted = (models: Models, counts: Reply["usage"], session = S1, nth = 1) =>
  Effect.gen(function* () {
    const sent = yield* Actions.call(LoopApi.actions.send, {
      session,
      id: nth === 1 ? I1 : I2,
      text: `message ${nth}`,
    });
    if (sent._tag !== "Sent") return yield* Effect.die(sent);
    yield* answer(models, replyUsing(counts));
    yield* until(session, runEnds(nth));
    return sent.seq;
  });

export const completed = (models: Models, purpose: string, counts: Reply["usage"], session = S1) =>
  Effect.gen(function* () {
    const sending = yield* Effect.forkChild(
      Actions.call(CompletionApi.actions.run, {
        session,
        purpose,
        model: fable,
        messages: [{ role: "user", parts: [{ type: "text", text: purpose }] }],
      }),
    );
    yield* answer(models, replyUsing(counts));
    yield* Fiber.join(sending);
  });

export const archived = (session = S1) =>
  Actions.call(LoopApi.actions.archive, { session, archived: true });

export const removed = (session = S1) => Actions.call(LoopApi.actions.delete, { session });

export const report = (input: typeof StatsApi.actions.report.input.Type = {}) =>
  Actions.call(StatsApi.actions.report, input);

export const byPurpose = Effect.map(report({ by: ["purpose"] }), ({ rows, failed }) => ({
  rows: rows.map(({ purpose, requests, usage }) => ({ purpose, requests, usage })),
  failed,
}));

export const entriesOf = (session = S1) => readAll(session);

export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.flatMap(Effect.result(effect), (result) =>
    result._tag === "Failure" ? Effect.succeed(result.failure) : Effect.die("the call succeeded"),
  );

// A plugin named by name whose read action answers pages from a list of records, page records at a time,
// or fails while broken.name is set.
export interface Source {
  readonly mount: Mounted;
  readonly reads: Array<string | null>;
  readonly broken: { message: string | undefined };
}

export const source = (
  name: string,
  records: ReadonlyArray<RequestRecord>,
  page = 2,
  hold?: (
    after: string | null,
  ) => Effect.Effect<void, ActionFailed, Actions | Uses<typeof TranscriptApi.name>>,
): Source => {
  const Api = Plugin.api(name as "acme/images", { actions: { requests: readRequests } });
  const reads: Array<string | null> = [];
  const broken: { message: string | undefined } = { message: undefined };
  const definition = Plugin.define(Api, {
    requires: [TranscriptApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          StatsApi.hooks.sources,
          (all) => Effect.succeed([...all, { kind: "request", action: Api.actions.requests.name }]),
          { stage: "extend" },
        );
        return {
          requests: {
            run: ({ after }) =>
              Effect.gen(function* () {
                reads.push(after);
                if (hold !== undefined) yield* hold(after);
                if (broken.message !== undefined) return yield* ActionFailed.failed(broken.message);
                const from = after === null ? 0 : records.findIndex(({ id }) => id === after) + 1;
                return records.slice(from, from + page);
              }),
          },
        };
      }),
  });
  return { mount: [name.replace("/", "-"), definition], reads, broken };
};

const AuditApi = Plugin.api("acme/audit", {
  actions: { requests: readRequests, tools: readTools },
});

// A source of two kinds with ids "1" and "2" each, that lists its tool kind only when withTools is set.
export const audit = (withTools: boolean) =>
  Plugin.define(AuditApi, {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          StatsApi.hooks.sources,
          (all) =>
            Effect.succeed([
              ...all,
              { kind: "request", action: AuditApi.actions.requests.name },
              ...(withTools
                ? [{ kind: "tool", action: AuditApi.actions.tools.name } as const]
                : []),
            ]),
          { stage: "extend" },
        );
        const unread = (id: string | null) => [1, 2].filter((n) => n > Number(id ?? 0));
        return {
          requests: {
            run: ({ after }) => Effect.succeed(unread(after).map((n) => record(String(n)))),
          },
          tools: {
            run: ({ after }) =>
              Effect.succeed(
                unread(after).map((n) => ({
                  id: String(n),
                  session: S1,
                  startedAt: null,
                  at: 1_000,
                  action: null,
                  failed: false,
                })),
              ),
          },
        };
      }),
  });

export const record = (
  id: string,
  at = 1_000,
  input = 1,
  cost?: number,
  model = "draw",
): RequestRecord => ({
  id,
  at,
  startedAt: null,
  error: null,
  purpose: "image",
  model: { provider: "acme", model },
  usage: cost === undefined ? used(input, 0) : costing(used(input, 0), cost),
});

export const writeEntries = (
  session: SessionId,
  entries: ReadonlyArray<{ readonly kind: string; readonly data: Schema.Json }>,
) =>
  Effect.flatMap(
    Actions.call(TranscriptApi.actions.write, { session, entries: entries as never }),
    (answered) =>
      answered._tag === "Written" ? Effect.succeed(answered.seqs) : Effect.die(answered),
  );

export const jsonOf = Schema.encodeSync(Schema.fromJsonString(Schema.Unknown));
