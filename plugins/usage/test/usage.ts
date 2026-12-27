// Runs pico/usage on a real kernel with the real pico/transcript, pico/loop and pico/completion, beside a
// pico/models double whose requests wait until the test answers them. A home is one boot in a directory
// that survives to the next boot, so a test can turn pico/usage on and restart.
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import { completion } from "@usepico/completion";
import { CompletionApi } from "@usepico/completion/api";
import { type KernelOptions, type Mounted, type Script, withKernel } from "@usepico/kernel/testing";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { readAll, runEnds, until } from "@usepico/loop/testing";
import type { Reply } from "@usepico/models/api";
import { answer, fable, scriptedModels, text } from "@usepico/models/testing";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { usage } from "@usepico/usage";
import { readUsage, UsageApi, type UsageRecord } from "@usepico/usage/api";

export { tempDir } from "@usepico/kernel/testing";
export { scriptedModels } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");

export const used = (input: number, output = 5, cacheRead = 0, cacheWrite = 0) => ({
  input,
  output,
  cacheRead,
  cacheWrite,
});

export const replyUsing = (counts: Reply["usage"]): Reply => ({ ...text("ok"), usage: counts });

export type Models = Effect.Success<typeof scriptedModels>;

export interface Home {
  readonly dir: string;
  readonly models: Models;
  readonly usage?: boolean;
  readonly sources?: ReadonlyArray<Mounted>;
  readonly handlers?: KernelOptions["handlers"];
}

export const boot = <A>(home: Home, script: Script<A>) =>
  withKernel(
    [
      ["transcript", transcript],
      ["models", home.models.definition, home.models.settings],
      ["loop", loop],
      ["completion", completion],
      ...(home.usage === false ? [] : ([["usage", usage]] as const)),
      ...(home.sources ?? []),
    ],
    script,
    { dir: home.dir, ...(home.handlers === undefined ? {} : { handlers: home.handlers }) },
  );

export const create = (session = S1, cwd = "/work/one") =>
  Actions.call(LoopApi.actions.create, { id: session, cwd, model: fable });

// One reply of the session's model, answered with these counts: sends a message, answers the request and
// waits for the run to end.
export const chatted = (models: Models, counts: Reply["usage"], session = S1, nth = 1) =>
  Effect.gen(function* () {
    yield* Actions.call(LoopApi.actions.send, {
      session,
      id: nth === 1 ? I1 : I2,
      text: `message ${nth}`,
    });
    yield* answer(models, replyUsing(counts));
    yield* until(session, runEnds(nth));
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

export const report = (input: typeof UsageApi.actions.report.input.Type = {}) =>
  Actions.call(UsageApi.actions.report, input);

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
  records: ReadonlyArray<UsageRecord>,
  page = 2,
  hold?: (after: string | null) => Effect.Effect<void>,
): Source => {
  const Api = Plugin.api(name as "acme/images", { actions: { usage: readUsage } });
  const reads: Array<string | null> = [];
  const broken: { message: string | undefined } = { message: undefined };
  const definition = Plugin.define(Api, {
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          UsageApi.hooks.sources,
          (all) => Effect.succeed([...all, Api.actions.usage.name]),
          { stage: "extend" },
        );
        return {
          usage: {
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

export const record = (id: string, at = 1_000, input = 1): UsageRecord => ({
  id,
  at,
  purpose: "image",
  model: { provider: "acme", model: "draw" },
  usage: used(input, 0),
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
