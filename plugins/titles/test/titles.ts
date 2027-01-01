// Runs pico/titles on a real kernel with the real pico/transcript and pico/loop, and pico/models
// scripted, beside a test plugin that calls their actions.
import * as Effect from "effect/Effect";
import type * as Kernel from "@usepico/kernel";
import { type Script, tempDir, withKernel } from "@usepico/kernel/testing";
import {
  Actions,
  type HandlerServices,
  Hooks,
  type Kernel as KernelService,
  KernelApi,
  type Uses,
} from "@usepico/kernel-api";
import { completion } from "@usepico/completion";
import { seedSettings, settingsMount } from "@usepico/settings/testing";
import { loop } from "@usepico/loop";
import { InputId, LoopApi } from "@usepico/loop/api";
import { fable } from "@usepico/models/testing";
import { titles } from "@usepico/titles";
import { TitlesApi } from "@usepico/titles/api";
import type { ModelRef } from "@usepico/models/api";
import { ServerApi } from "@usepico/server/api";
import { transcript } from "@usepico/transcript";
import { type Seq, SessionId, TranscriptApi } from "@usepico/transcript/api";

export { tempDir } from "@usepico/kernel/testing";
export { scriptedModels } from "@usepico/models/testing";

export const S1 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
export const S2 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TS");
export const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TT");
export const S9 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T9");
export const I1 = InputId.make("01KDVDNAZ9GMVY4WD7SY5WWXHK");
export const I2 = InputId.make("01KDVDNAZFKHP1DQ6EJXHTHPZS");
export const I3 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QT");

type Models = Pick<Kernel.Enabled, "definition">;

export interface Options {
  readonly dir?: string;
  readonly more?: () => Effect.Effect<
    void,
    never,
    Hooks | Uses<typeof TitlesApi.name> | Uses<typeof TranscriptApi.name>
  >;
  readonly transcript?: typeof transcript;
  readonly settings?: { readonly model?: ModelRef };
}

// Runs script on a kernel with pico/transcript, models, pico/loop and pico/titles, in dir or a temp
// directory, once every plugin is up.
export const asTitles = <A>(models: Models, script: Script<A>, options: Options = {}) =>
  Effect.gen(function* () {
    const dir = options.dir ?? (yield* tempDir);
    if (options.settings?.model !== undefined)
      yield* seedSettings(`${dir}/settings`, { "pico/titles/model": options.settings.model });
    return yield* withKernel(
      [
        settingsMount,
        ["transcript", options.transcript ?? transcript],
        ["models", models.definition],
        ["completion", completion],
        ["loop", loop],
        ["titles", titles],
      ],
      script,
      {
        dir,
        ...(options.more === undefined ? {} : { handlers: options.more() }),
      },
    );
  });

// Lets every other fiber take many turns, for a check that something did not happen.
export const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

type ActionCall = (typeof KernelApi.hooks)["action-call"]["value"]["Type"];

// Registers a pico/kernel/action-call handler in extend.
export const onActionCall = <R extends HandlerServices | KernelService | Uses<string>>(
  handler: (value: ActionCall) => Effect.Effect<ActionCall, unknown, R>,
) => Hooks.on(KernelApi.hooks["action-call"], handler, { stage: "extend" });

export const made = (id: SessionId) =>
  Actions.call(LoopApi.actions.create, { id, cwd: "/tmp/w", model: fable });

let written = 0;

// What a client of pico/server and pico/loop leave in a session: an input, then runs that each end as
// given with the text of the replies they made, written straight to the transcript.
export const client = (session: SessionId, text: string, from: string = ServerApi.name) =>
  Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [
      {
        kind: "input",
        key: `01KDVDNC${String((written += 1)).padStart(18, "0")}`,
        data: { from, text },
      },
    ],
  });

type RunEnd = "Done" | "Interrupted" | "WaitingForUser";

export const lastSeq = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, limit: 1 }),
    ({ last }) => last as Seq,
  );

// Replies that saw everything before them, or the entries up to seen.
export const run = (
  session: SessionId,
  replies: ReadonlyArray<string | null>,
  end: RunEnd = "Done",
  seen?: Seq,
) =>
  Effect.gen(function* () {
    const { last } = yield* Actions.call(TranscriptApi.actions.read, { session, limit: 1 });
    return yield* Actions.call(TranscriptApi.actions.write, {
      session,
      entries: [
        { kind: "run-start", data: {} },
        ...replies.map((said) => ({
          kind: "model-result",
          data: {
            _tag: "Reply",
            model: fable,
            content:
              said === null
                ? [{ type: "call", id: "call_1", name: "shell", input: {} }]
                : [{ type: "text", text: said }],
            stop: "end",
            usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
            seen: seen ?? last ?? 0,
          },
        })),
        { kind: "run-end", data: { _tag: end } },
      ],
    });
  });

// What pico/rewind writes when the conversation goes on after the entry before the input at seq.
export const rewind = (session: SessionId, input: Seq) =>
  Effect.gen(function* () {
    const {
      entries: [before],
    } = yield* Actions.call(TranscriptApi.actions.read, {
      session,
      before: input,
      order: "desc",
      limit: 1,
    });
    return yield* Actions.call(TranscriptApi.actions.write, {
      session,
      entries: [{ kind: "rewind", data: { after: before?.seq ?? 0 } }],
    });
  });

// What pico/rewind writes when the conversation goes on after the entry at seq.
export const rewindAfter = (session: SessionId, after: Seq) =>
  Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [{ kind: "rewind", data: { after } }],
  });

export const storedTitles = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["title"] },
    }),
    ({ entries }) => entries,
  );

export const completionsOf = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, {
      session,
      where: { _tag: "In", field: "kind", values: ["completion"] },
    }),
    ({ entries }) => entries.map(({ data }) => data),
  );
