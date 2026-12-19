// Runs pico/history on a real kernel with the plugins it needs, pico/transcript and pico/tools, and
// pico/loop beside a pico/models double that answers with the text "ok" or the tool call a message
// asks for. The script
// runs as acme/notes, a test plugin that writes entries, sends inputs and calls pico/history.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@usepico/kernel";
import {
  type ActionFailed,
  Actions,
  type Call,
  type HandlerServices,
  Hooks,
  Kernel as KernelService,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { history } from "@usepico/history";
import { HistoryApi } from "@usepico/history/api";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import {
  type ModelRef,
  ModelsApi,
  type ReplyPart,
  ToolCallId,
  ToolName,
} from "@usepico/models/api";
import { tools } from "@usepico/tools";
import { ToolsApi } from "@usepico/tools/api";
import { transcript } from "@usepico/transcript";
import { type Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TT");

export const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };

// The epoch millis of an ISO 8601 date-time with an offset.
export const millis = (iso: string) => DateTime.toEpochMillis(DateTime.makeUnsafe(iso));

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

let inputs = 0;

// An input as pico/loop writes it, with a key of its own.
export const user = (text: string, from = "pico/server", notice?: true): NewEntry => ({
  kind: "input",
  key: `01KDVDNC${String((inputs += 1)).padStart(18, "0")}`,
  data: notice === undefined ? { from, text } : { from, text, notice },
});

export const reply = (content: ReadonlyArray<ReplyPart>): NewEntry => ({
  kind: "model-result",
  data: {
    _tag: "Reply",
    model: fable,
    content: content.map((part) => ({ ...part })),
    stop: "end",
    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
    seen: 0,
  },
});

export const said = (text: string) => reply([{ type: "text", text }]);

export const toolResult = (text: string): NewEntry => ({
  kind: "tool-result",
  data: { call: "c1", failed: false, text, output: { text } },
});

const NotesApi = Plugin.api("acme/notes", {});
const WriterApi = Plugin.api("acme/writer", {});

type Script<A, Name extends string> = Effect.Effect<
  A,
  ActionFailed,
  HandlerServices | UsesEach<Name> | Scope.Scope | KernelService
>;

// Uses of each name, as a plugin's handlers get them.
type UsesEach<Name extends string> = Name extends unknown ? Uses<Name> : never;

const replyWith = (content: ReadonlyArray<ReplyPart>) => ({
  _tag: "Reply" as const,
  model: fable,
  content,
  stop: "end" as const,
  usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
});

// A user message "tool_run <name> <args as JSON>" gets a reply that calls that tool through
// tool_run; every other request gets the text "ok".
const toolRun = /^tool_run (\S+) (.*)$/su;

const models = Plugin.define(ModelsApi, {
  setup: () =>
    Effect.succeed({
      check: { run: () => Effect.succeed({ contextWindow: null }) },
      reply: {
        run: ({ messages }: typeof ModelsApi.actions.reply.input.Type) => {
          const last = messages.at(-1);
          const said =
            last?.role === "user" ? last.parts.findLast((part) => part.type === "text") : undefined;
          const asked = said?.type === "text" ? toolRun.exec(said.text) : null;
          return Effect.succeed(
            asked === null
              ? replyWith([{ type: "text", text: "ok" }])
              : replyWith([
                  {
                    type: "call",
                    id: ToolCallId.make("call-1"),
                    name: ToolName.make("tool_run"),
                    input: { name: asked[1] ?? "", args: JSON.parse(asked[2] ?? "{}") },
                  },
                ]),
          );
        },
      },
    }),
});

type Definition = Kernel.Enabled["definition"];

const run = <A>(
  dir: string | undefined,
  definitions: ReadonlyArray<readonly [string, Definition]>,
  runner: (done: Deferred.Deferred<A, ActionFailed>) => Definition,
) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const root = dir ?? (yield* fs.makeTempDirectoryScoped());
    const done = yield* Deferred.make<A, ActionFailed>();
    const enabled = [...definitions, ["script", runner(done)] as const];
    for (const [name] of enabled) yield* fs.makeDirectory(`${root}/${name}`, { recursive: true });
    const plugins = enabled.map(([name, definition]) => ({
      definition,
      settings: {},
      paths: { data: `${root}/${name}`, user: `${root}/user`, homedir: `${root}/home` },
    }));
    return yield* Effect.scoped(
      Effect.andThen(Layer.build(Kernel.layer({ plugins })), Deferred.await(done)),
    );
  }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

export interface Options {
  // The directory that holds each plugin's data, kept across kernels; a temp directory otherwise.
  readonly dir?: string;
  // More plugins to run, each with the name of its data directory.
  readonly extra?: ReadonlyArray<readonly [string, Definition]>;
  // pico/transcript, when not the plugin itself.
  readonly transcript?: Definition;
}

type HistoryUses =
  | typeof NotesApi.name
  | typeof HistoryApi.name
  | typeof TranscriptApi.name
  | typeof LoopApi.name
  | typeof ToolsApi.name
  | typeof KernelApi.name;

// Starts a kernel with pico/history and runs script as acme/notes once every plugin is up.
export const withHistory = <A>(script: Script<A, HistoryUses>, options: Options = {}) =>
  run<A>(
    options.dir,
    [
      ["transcript", options.transcript ?? transcript],
      ["models", models],
      ["loop", loop],
      ["tools", tools],
      ["history", history],
      ...(options.extra ?? []),
    ],
    (done) =>
      Plugin.define(NotesApi, {
        requires: [HistoryApi, TranscriptApi, LoopApi, ToolsApi, KernelApi],
        setup: () =>
          Effect.gen(function* () {
            const scope = yield* Scope.Scope;
            yield* Hooks.on(
              KernelApi.hooks.started,
              () =>
                Effect.asVoid(
                  Effect.forkIn(
                    Effect.flatMap(Effect.exit(Effect.scoped(script)), (exit) =>
                      Deferred.done(done, exit),
                    ),
                    scope,
                  ),
                ),
              { stage: "extend" },
            );
          }),
      }),
  );

// Starts a kernel with pico/transcript alone and runs script as acme/writer.
export const withoutHistory = <A>(
  script: Effect.Effect<
    A,
    ActionFailed,
    HandlerServices | UsesEach<typeof WriterApi.name | typeof TranscriptApi.name> | Scope.Scope
  >,
  dir: string,
) =>
  run<A>(dir, [["transcript", transcript]], (done) =>
    Plugin.define(WriterApi, {
      requires: [TranscriptApi],
      setup: () =>
        Effect.gen(function* () {
          const scope = yield* Scope.Scope;
          yield* Hooks.on(
            KernelApi.hooks.started,
            () =>
              Effect.asVoid(
                Effect.forkIn(
                  Effect.flatMap(Effect.exit(Effect.scoped(script)), (exit) =>
                    Deferred.done(done, exit),
                  ),
                  scope,
                ),
              ),
            { stage: "extend" },
          );
        }),
    }),
  );

export const create = (session: SessionId) =>
  Actions.call(TranscriptApi.actions.create, { id: session, cwd: "/tmp/w" });

type Seqs<E extends ReadonlyArray<unknown>> = { readonly [K in keyof E]: Seq };

const writeOne = (session: SessionId, entry: NewEntry) =>
  Effect.flatMap(
    Actions.call(TranscriptApi.actions.write, { session, entries: [entry] }),
    (written) =>
      written._tag === "Written" && written.seqs[0] !== undefined
        ? Effect.succeed(written.seqs[0])
        : Effect.die(`the write answered ${written._tag}`),
  );

// Writes entries to session one at a time, and returns their seqs in a tuple of the same length.
export const write = <const E extends ReadonlyArray<NewEntry>>(session: SessionId, entries: E) =>
  Effect.map(
    Effect.forEach(entries, (entry) => writeOne(session, entry)),
    (seqs) => seqs as unknown as Seqs<E>,
  );

export const search = (input: typeof HistoryApi.actions.search.input.Type) =>
  Actions.call(HistoryApi.actions.search, input);

export const read = (input: typeof HistoryApi.actions.read.input.Type) =>
  Actions.call(HistoryApi.actions.read, input);

const stillIndexing = / still being indexed; /u;

// Waits until pico/history has indexed the message at seq, and so every entry before it, and has
// caught up with what was written while it was off.
export const indexed = (session: SessionId, seq: Seq) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < 20_000; turn++) {
      const { messages, text } = yield* read({ session, around: seq, window: 0 });
      if (messages.some((message) => message.seq === seq) && !stillIndexing.test(text)) return;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(`pico/history never indexed ${session} #${seq}`);
  });

export const seqsOf = (found: { readonly hits: ReadonlyArray<{ readonly seq: Seq }> }) =>
  found.hits.map(({ seq }) => seq);

// The failure message of a call that should fail.
export const failureOf = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.flatMap(Effect.result(effect), (result) =>
    result._tag === "Failure"
      ? Effect.succeed(result.failure.message)
      : Effect.die("the call succeeded"),
  );

// Calls an action of a plugin acme/notes does not require, and answers its output.
export const callByName = (action: string, input: Schema.Json) =>
  Effect.flatMap(KernelService.call(action, input), (outcome) =>
    outcome._tag === "Success"
      ? Effect.succeed(outcome.output)
      : Effect.die(`${action} failed: ${outcome.message}`),
  );

// Waits until session has count run-end entries.
export const runsEnded = (session: SessionId, count: number) =>
  Effect.gen(function* () {
    for (let turn = 0; turn < 100_000; turn++) {
      const { entries } = yield* Actions.call(TranscriptApi.actions.read, {
        session,
        where: { _tag: "In", field: "kind", values: ["run-end"] },
      });
      if (entries.length >= count) return;
      yield* Effect.yieldNow;
    }
    return yield* Effect.die(`${session} never ended ${count} runs`);
  });

export const clockAt = (iso: string) => TestClock.setTime(millis(iso));

// Writes entries to session one at a time, each at the time given with it.
export const writeAt = <const E extends ReadonlyArray<readonly [string, NewEntry]>>(
  session: SessionId,
  timed: E,
) =>
  Effect.map(
    Effect.forEach(timed, ([iso, entry]) =>
      Effect.andThen(TestClock.setTime(millis(iso)), writeOne(session, entry)),
    ),
    (seqs) => seqs as unknown as Seqs<E>,
  );

const inputIds = ["01KDVDNAZ9GMVY4WD7SY5WWXHK", "01KDVDNAZFKHP1DQ6EJXHTHPZS"];

// Sends session its nth input, from 1, with text, as acme/notes.
export const send = (session: SessionId, nth: 1 | 2, text: string) =>
  Effect.flatMap(
    Actions.call(LoopApi.actions.send, {
      session,
      id: InputId.make(inputIds[nth - 1] ?? ""),
      text,
    }),
    (sent) =>
      sent._tag === "Sent" ? Effect.succeed(sent.seq) : Effect.die(`send answered ${sent._tag}`),
  );

type Held = "read" | "list";

export interface Hold {
  readonly armed: Ref.Ref<((action: Held, input: unknown) => boolean) | undefined>;
  // Done when a held call has its answer and waits for release.
  readonly entered: Deferred.Deferred<void>;
  readonly release: Deferred.Deferred<void>;
}

export const makeHold = Effect.all({
  armed: Ref.make<((action: Held, input: unknown) => boolean) | undefined>(undefined),
  entered: Deferred.make<void>(),
  release: Deferred.make<void>(),
});

// Holds the answer of the first call that the armed check picks until release, then disarms.
const held = <A, E, R>(hold: Hold, action: Held, input: unknown, answer: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const picks = yield* Ref.modify(hold.armed, (when) =>
      when !== undefined && when(action, input) ? [true, undefined] : [false, when],
    );
    if (!picks) return yield* answer;
    const answered = yield* answer;
    yield* Deferred.succeed(hold.entered, undefined);
    yield* Deferred.await(hold.release);
    return answered;
  });

// pico/transcript, whose read and list answers the hold can keep back.
export const heldTranscript = (hold: Hold) =>
  Plugin.define(TranscriptApi, {
    setup: (settings) =>
      Effect.map(transcript.setup(settings), (handlers) => ({
        ...handlers,
        read: {
          run: (range: typeof TranscriptApi.actions.read.input.Type, call: Call) =>
            held(hold, "read", range, handlers.read.run(range, call)),
        },
        list: {
          run: (input: typeof TranscriptApi.actions.list.input.Type, call: Call) =>
            held(hold, "list", input, handlers.list.run(input, call)),
        },
      })),
  });

// pico/transcript whose tail streams fail once fail is done; a stream subscribed after that runs on.
export const breakingTranscript = (fail: Deferred.Deferred<void>) =>
  Plugin.define(TranscriptApi, {
    setup: (settings) =>
      Effect.map(transcript.setup(settings), (handlers) => ({
        ...handlers,
        tail: {
          run: (input: typeof TranscriptApi.actions.tail.input.Type, call: Call) =>
            Effect.gen(function* () {
              const stream = yield* handlers.tail.run(input, call);
              if (yield* Deferred.isDone(fail)) return stream;
              return Stream.merge(
                stream,
                Stream.fromEffectDrain(
                  Effect.andThen(Deferred.await(fail), Effect.die("the tail broke")),
                ),
              );
            }),
        },
      })),
  });
