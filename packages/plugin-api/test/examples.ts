import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as Types from "effect/Types";
import {
  Action,
  Actions,
  type Context,
  Decision,
  Delegate,
  type Entry,
  Hook,
  Hooks,
  type InputConflict,
  InputId,
  Lifecycle,
  Message,
  type NotDescendant,
  type ParentNotFound,
  Plugin,
  Providers,
  Rule,
  Seq,
  SessionId,
  type SessionExists,
  type SessionNotFound,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { Job } from "./job/api.ts";

const Guard = Plugin.api("pico/guard", {});
export const guard = Plugin.define(Guard, {
  settings: Schema.Struct({
    rules: Schema.Array(Schema.Struct({ match: Rule, message: Schema.String })),
  }),
  setup: ({ rules }) =>
    Effect.forEach(rules, ({ match, message }) =>
      Hooks.actionCall.on(match, () => Effect.succeed(Decision.block(message)), { after: "*" }),
    ),
});

const Models = Plugin.api("pico/models", {
  actions: {
    complete: Action.query({
      description: "Complete a prompt with the session's model.",
      expose: "never",
      input: Schema.Struct({ prompt: Schema.String, messages: Schema.Array(Message) }),
      output: Schema.Struct({ text: Schema.String }),
    }),
  },
});

const Echoing = Plugin.api("pico/echoing", {});
export const echoing = Plugin.define(Echoing, {
  setup: () =>
    Providers.register("echoing", {
      call: (context) =>
        Effect.succeed({
          _tag: "Reply",
          content: [
            { type: "text", text: `${context.model.model} read ${context.messages.length}` },
          ],
          stop: "end",
          usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        }),
    }),
});

const Compaction = Plugin.api("pico/compaction", {
  hooks: { "summary-prompt": Hook.define(Schema.String) },
});
const summarize = (context: Context, seq: Seq) =>
  Hooks.run(Compaction.hooks["summary-prompt"], "Summarize the conversation so far.").pipe(
    Effect.flatMap((prompt) =>
      Actions.call(Models.actions.complete, {
        prompt,
        messages: context.messages.filter((message) => message.seq < seq),
      }),
    ),
    Effect.map(({ text }) => ({
      ...context,
      messages: [{ role: "user" as const, seq, parts: [{ type: "text" as const, text }] }],
    })),
  );
export const compaction = Plugin.define(Compaction, {
  requires: [Models],
  setup: () =>
    Hooks.context(
      {
        init: Effect.succeed,
        entry: (context, entry) =>
          entry.kind === "model-result" &&
          entry.data._tag === "Error" &&
          entry.data.error._tag === "Overflow"
            ? summarize(context, entry.seq)
            : Effect.succeed(context),
      },
      { timeout: Duration.minutes(3) },
    ),
});

const Title = Plugin.api("pico/title", {});
const titleCursor: Effect.Effect<Seq> = Effect.succeed(Seq.make(0));
const saveTitle = (
  _cursor: Seq,
  _titled?: { readonly session: SessionId; readonly title: string },
): Effect.Effect<void> => Effect.void;
export const title = Plugin.define(Title, {
  requires: [Models],
  setup: () =>
    Lifecycle.afterStartup(
      Effect.flatMap(titleCursor, (cursor) =>
        Stream.runForEach(Transcript.tail(cursor), (entry) =>
          Effect.gen(function* () {
            if (entry.kind !== "run-end" || !(yield* Sessions.exists(entry.session)))
              return yield* saveTitle(entry.seq);
            const entries = yield* Transcript.read(entry.session);
            const { text } = yield* Actions.call(Models.actions.complete, {
              prompt: `Title this conversation of ${entries.length} entries in five words.`,
              messages: [],
            });
            yield* saveTitle(entry.seq, { session: entry.session, title: text });
          }).pipe(Effect.catchTag("ActionFailed", () => saveTitle(entry.seq))),
        ),
      ),
    ),
});

export const sessionTail: Stream.Stream<Entry, never, Transcript> = Transcript.tail(
  Seq.make(1017),
  { session: SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR") },
);

const Paths = Plugin.api("pico/paths", {});
export const paths = Plugin.define(Paths, {
  setup: () =>
    Hooks.on(Compaction.hooks["summary-prompt"], (prompt) =>
      Effect.succeed(`${prompt}\nKeep every file path the conversation mentions.`),
    ),
});

const Repl = Plugin.api("pico/repl", {
  actions: {
    run: Action.command({
      name: "repl",
      description: "Run TypeScript that may call actions through pico.call.",
      expose: "eager",
      session: true,
      delegates: true,
      input: Schema.Struct({ code: Schema.String }),
      output: Schema.Struct({ stdout: Schema.String }),
    }),
  },
});
export const repl = Plugin.define(Repl, {
  setup: () =>
    Effect.succeed({
      run: {
        run: ({ code }) =>
          Delegate.call("bash", { command: code }, { timeout: Duration.minutes(20) }).pipe(
            Effect.map(({ text }) => ({ stdout: text })),
          ),
      },
    }),
});

const Reports = Plugin.api("pico/reports", {});
const parent = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TR");
const reportsCursor: Effect.Effect<Seq> = Effect.succeed(Seq.make(0));
const saveReportsCursor = (_cursor: Seq): Effect.Effect<void> => Effect.void;
export const reports = Plugin.define(Reports, {
  optional: [Job],
  setup: () =>
    Lifecycle.afterStartup(
      Effect.flatMap(reportsCursor, (cursor) =>
        Stream.runForEach(Transcript.tail(cursor), (entry) =>
          Effect.gen(function* () {
            if (entry.kind === "run-end") {
              const wait = yield* Actions.find(Job.actions.wait);
              if (Option.isSome(wait))
                yield* Effect.ignore(wait.value({ seconds: 1 }, { session: entry.session }));
              yield* Effect.ignore(
                Sessions.send(parent, {
                  id: InputId.make("01KDVDNAZVSC6CQYPYG41T2C9G"),
                  text: "Report the jobs that ended.",
                }),
              );
            }
            yield* saveReportsCursor(entry.seq);
          }),
        ),
      ),
    ),
});

const child = SessionId.make("01KDVDNAZWHS58S64A47AQ8QV6");
export const startChild: Effect.Effect<boolean, never, Sessions> = Sessions.create({
  id: child,
  parent,
  cwd: "~/.pico/work/01KDVDNAZWHS58S64A47AQ8QV6",
}).pipe(
  Effect.as(true),
  Effect.catchTags({
    SessionExists: ({ session }) =>
      Effect.logWarning(`not starting ${session}: another session has its id`).pipe(
        Effect.as(false),
      ),
    ParentNotFound: ({ session, parent: gone }) =>
      Effect.logWarning(`not starting ${session}: its parent ${gone} is gone`).pipe(
        Effect.as(false),
      ),
  }),
);
export const reportToParent: Effect.Effect<Option.Option<Seq>, never, Sessions> = Sessions.send(
  parent,
  { id: InputId.make("01KDVDNAZX8DQ7N17QADFVZ2F7"), text: "The child session finished." },
).pipe(
  Effect.asSome,
  Effect.catchTags({
    SessionNotFound: ({ session }) =>
      Effect.logWarning(`dropped the report: ${session} is gone`).pipe(Effect.as(Option.none())),
    InputConflict: ({ session, input }) =>
      Effect.logError(`${session} already has another input ${input}`).pipe(
        Effect.as(Option.none()),
      ),
  }),
);

export const stopChild: Effect.Effect<void, never, Sessions> = Sessions.interrupt(child, {
  children: true,
}).pipe(
  Effect.catchTag("NotDescendant", ({ session, caller }) =>
    Effect.logWarning(`${caller} may not stop ${session}: it is not a descendant`),
  ),
);

export const createErrors: Types.Equals<
  Effect.Error<ReturnType<typeof Sessions.create>>,
  SessionExists | ParentNotFound
> = true;
export const sendErrors: Types.Equals<
  Effect.Error<ReturnType<typeof Sessions.send>>,
  SessionNotFound | InputConflict
> = true;
export const interruptErrors: Types.Equals<
  Effect.Error<ReturnType<typeof Sessions.interrupt>>,
  NotDescendant
> = true;
export const deleteErrors: Types.Equals<
  Effect.Error<ReturnType<typeof Sessions.delete>>,
  NotDescendant
> = true;
export const notDescendantSession: Types.Equals<NotDescendant["session"], SessionId> = true;
export const notDescendantCaller: Types.Equals<NotDescendant["caller"], SessionId> = true;
export const inputConflictSession: Types.Equals<InputConflict["session"], SessionId> = true;
export const inputConflictInput: Types.Equals<InputConflict["input"], InputId> = true;
export const sessionExistsSession: Types.Equals<SessionExists["session"], SessionId> = true;
export const parentNotFoundSession: Types.Equals<ParentNotFound["session"], SessionId> = true;
export const parentNotFoundParent: Types.Equals<ParentNotFound["parent"], SessionId> = true;
export const sessionNotFoundSession: Types.Equals<SessionNotFound["session"], SessionId> = true;

const JobLines = Plugin.api("pico/job-lines", {
  actions: {
    lines: Action.query({
      description: "One line per job of the session, numbered after `after`.",
      stream: true,
      session: true,
      input: Schema.Struct({ after: Schema.Int }),
      output: Schema.Struct({ seq: Schema.Int, text: Schema.String }),
    }),
  },
});
export const jobLines = Plugin.define(JobLines, {
  requires: [Job],
  setup: () =>
    Effect.succeed({
      lines: {
        run: ({ after }, call) =>
          Stream.fromEffect(Actions.call(Job.actions.list, {}, { session: call.session })).pipe(
            Stream.flatMap((jobs) => Stream.fromIterable(jobs)),
            Stream.map((job, at) => ({ seq: after + at + 1, text: `${job.id} ${job.title}` })),
          ),
      },
    }),
});
