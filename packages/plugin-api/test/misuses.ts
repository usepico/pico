import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  Action,
  Actions,
  Decision,
  Delegate,
  Hook,
  Hooks,
  Lifecycle,
  ParentNotFound,
  Plugin,
  Providers,
  type Rule,
  Seq,
  SessionExists,
  type SessionId,
  SessionNotFound,
  Sessions,
  Transcript,
} from "@pico/plugin-api";
import { Job } from "./job/api.ts";

const Note = Schema.Struct({ text: Schema.String });

const Notes = Plugin.api("pico/notes", {
  actions: {
    add: Action.command({
      description: "Add a note.",
      input: Note,
      output: Schema.Struct({ count: Schema.Int }),
    }),
    list: Action.query({
      description: "List the notes.",
      output: Schema.Array(Note),
    }),
  },
});

const list = { run: () => Effect.succeed([{ text: "buy milk" }]) };

export const missingHandler = Plugin.define(Notes, {
  // @ts-expect-error (a) setup returns no handler for `add`
  setup: () => Effect.succeed({ list }),
});

export const misnamedHandler = Plugin.define(Notes, {
  // @ts-expect-error (b) handlers are keyed by `add`, not by the action name `notes_add`
  setup: () => Effect.succeed({ notes_add: { run: () => Effect.succeed({ count: 1 }) }, list }),
});
// @ts-expect-error (b) the derived name is `notes_add`
export const addName: "notes-add" = Notes.actions.add.name;

export const extraHandler = Plugin.define(Notes, {
  setup: () =>
    // @ts-expect-error (extra) a handler for an undeclared action never runs
    Effect.succeed({ add: { run: () => Effect.succeed({ count: 1 }) }, list, typo: list }),
});

export const sessionless = Plugin.define(Notes, {
  setup: () =>
    Effect.succeed({
      add: {
        run: ({ text }, call) => {
          // @ts-expect-error (c) `add` lacks `session: true`, so `call.session` may be undefined
          const session: SessionId = call.session;
          return Effect.succeed({ count: text.length + session.length });
        },
      },
      list,
    }),
});

// @ts-expect-error (d) `job_list` has `session: true`
export const unsessioned = Actions.call(Job.actions.list, {});
export const unsessionedFind = Actions.find(Job.actions.wait).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.succeed([]),
      // @ts-expect-error (d) `job_wait` has `session: true`, also when found through Actions.find
      onSome: (wait) => wait({ seconds: 60 }),
    }),
  ),
);

declare const someone: SessionId;
export const misfedFind = Actions.find(Job.actions.wait).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.succeed([]),
      // @ts-expect-error (F3) `job_wait` takes `seconds`, also when found through Actions.find
      onSome: (wait) => wait({ secs: 60 }, { session: someone }),
    }),
  ),
);

export const blankInput = Action.command({
  description: "Reset the printer.",
  // @ts-expect-error (input) an empty Struct accepts any value; leave input out
  input: Schema.Struct({}),
  output: Schema.Struct({}),
});

const Nothing = Schema.Struct({});
export const blankAlias = Action.query({
  description: "Read the toner level.",
  // @ts-expect-error (input, alias) an empty Struct behind a name accepts any value as well
  input: Nothing,
  output: Schema.Struct({ level: Schema.Int }),
});

export const Slow = Plugin.api("pico/slow", {
  actions: {
    crawl: Action.command({
      description: "Crawl a site.",
      // @ts-expect-error (e) a fixed timeout is a Duration
      timeout: 1_800_000,
      input: Schema.Struct({ url: Schema.String }),
      output: Schema.Struct({ pages: Schema.Int }),
    }),
  },
});
export const slowCall = Actions.call(
  Notes.actions.add,
  { text: "buy milk" },
  // @ts-expect-error (e) CallOptions.timeout is a Duration
  { timeout: 60_000 },
);
export const slowHook = Hooks.context(
  { init: Effect.succeed, entry: (context) => Effect.succeed(context) },
  // @ts-expect-error (e) HandlerOptions.timeout is a Duration
  { timeout: 10_000 },
);

export const replayedQuery = Action.query({
  description: "List the notes.",
  // @ts-expect-error (f) only a command declares replaySafe
  replaySafe: true,
  output: Schema.Array(Note),
});

export const replayedDelegate = Action.command({
  description: "Run code that calls actions by name.",
  delegates: true,
  // @ts-expect-error (g) a delegating command must not rerun after a crash
  replaySafe: true,
  input: Schema.Struct({ code: Schema.String }),
  output: Schema.Struct({ stdout: Schema.String }),
});

declare const maybe: boolean;
declare const maybeTimeout: { readonly timeout?: Duration.Duration };
declare const maybeName: { readonly name?: string };

export const maybeDelegating = Action.command({
  description: "Run code that may call actions by name.",
  delegates: maybe,
  // @ts-expect-error (g, widened) a command that may delegate must not rerun after a crash
  replaySafe: true,
  input: Schema.Struct({ code: Schema.String }),
  output: Schema.Struct({ stdout: Schema.String }),
});

const Maybe = Plugin.api("pico/maybe", {
  actions: {
    look: Action.query({
      description: "Look around.",
      session: maybe,
      output: Note,
    }),
    crawl: Action.command({
      ...maybeTimeout,
      description: "Crawl a site.",
      input: Schema.Struct({ url: Schema.String }),
      output: Schema.Struct({ pages: Schema.Int }),
    }),
    find: Action.query({ ...maybeName, description: "Find a note.", input: Note, output: Note }),
  },
});
// @ts-expect-error (d, widened) `look` may need a session
export const maybeUnsessioned = Actions.call(Maybe.actions.look, {});
// @ts-expect-error (b, widened) `find` may carry its own name
export const maybeFindName: "maybe_find" = Maybe.actions.find.name;
export const maybeDoubleTimeout = Plugin.define(Maybe, {
  setup: () =>
    // @ts-expect-error (S7, widened) `crawl` may declare a fixed timeout in api.ts
    Effect.succeed({
      look: { run: () => Effect.succeed({ text: "look" }) },
      crawl: { run: () => Effect.succeed({ pages: 1 }), timeout: () => Duration.minutes(5) },
      find: { run: (note) => Effect.succeed(note) },
    }),
});

export const wrongOutput = Plugin.define(Notes, {
  setup: () =>
    // @ts-expect-error (h) `add` outputs `count` as a number
    Effect.succeed({
      add: { run: ({ text }) => Effect.succeed({ count: text }) },
      list,
    }),
});

declare const anyBash: Rule;
export const outcomeDecision = Hooks.actionCall.on(anyBash, (_call, input) =>
  // @ts-expect-error (i) a handler decides; the core makes the outcome
  Effect.succeed({ _tag: "Success", output: input }),
);
export const SummaryPrompt = Plugin.api("pico/summary", {
  hooks: { prompt: Hook.define(Schema.String) },
});
export const wrongListener = Hooks.on(SummaryPrompt.hooks.prompt, (prompt) =>
  // @ts-expect-error (S3) a listener returns the hook's value type
  Effect.succeed(prompt.length),
);
export const blocks = Hooks.actionCall.on(anyBash, () => Effect.succeed(Decision.block("no")));

// @ts-expect-error (id) a plugin id is <scope>/<name> in lowercase kebab
export const BadId = Plugin.api("Pico/Notes", {});
declare const unionId: "pico/good" | "Pico/bad";
// @ts-expect-error (id, union) every member of the union must be a plugin id
export const UnionId = Plugin.api(unionId, {});
export const BadKey = Plugin.api("pico/bad-key", {
  // @ts-expect-error (key) an action key is lowercase kebab
  actions: { log_entries: Action.query({ description: "x", input: Note, output: Note }) },
});
export const BadName = Action.query({
  // @ts-expect-error (name) an action name has no dot
  name: "notes.add",
  description: "x",
  input: Note,
  output: Note,
});
declare const unionName: "good" | "bad.name";
export const UnionName = Action.query({
  // @ts-expect-error (name, union) every member of the union must be an action name
  name: unionName,
  description: "x",
  input: Note,
  output: Note,
});
export const BadHook = Plugin.api("pico/bad-hook", {
  // @ts-expect-error (hook-key) a hook key is lowercase kebab
  hooks: { summaryPrompt: Hook.define(Schema.String) },
});

export const doubleTimeout = Plugin.define(Job, {
  setup: () =>
    // @ts-expect-error (S7) `report` declares a fixed timeout in api.ts
    Effect.succeed({
      list: { run: () => Effect.succeed([]) },
      cancel: { run: () => Effect.die("unused") },
      wait: { run: () => Effect.succeed([]) },
      report: { run: () => Effect.succeed({ reported: 0 }), timeout: () => Duration.minutes(5) },
    }),
});

// @effect-diagnostics missingEffectContext:off
export const undelegated = Plugin.define(Notes, {
  setup: () =>
    // @ts-expect-error (S11) `add` does not declare `delegates: true`
    Effect.succeed({
      add: {
        run: ({ text }) =>
          Delegate.call("bash", { command: `echo ${text}` }).pipe(Effect.as({ count: 1 })),
      },
      list,
    }),
});
// @effect-diagnostics missingEffectContext:error

interface Look {
  readonly description: string;
  readonly input: typeof Note;
  readonly output: typeof Note;
}
declare const lookWithSession: Look | (Look & { readonly session: true });
declare const lookWithName: Look | (Look & { readonly name: "renamed" });
declare const lookWithTimeout: Look | (Look & { readonly timeout: Duration.Duration });
declare const lookWithReplay:
  | Look
  | (Look & { readonly delegates: true; readonly replaySafe: true });

const Either = Plugin.api("pico/either", {
  actions: {
    look: Action.query(lookWithSession),
    named: Action.query(lookWithName),
    crawl: Action.command(lookWithTimeout),
  },
});
// @ts-expect-error (d, union) one member of `look`'s spec has `session: true`
export const eitherUnsessioned = Actions.call(Either.actions.look, { text: "x" });
// @ts-expect-error (b, union) one member of `named`'s spec carries its own name
export const eitherName: "either_named" = Either.actions.named.name;
export const eitherDoubleTimeout = Plugin.define(Either, {
  setup: () =>
    // @ts-expect-error (S7, union) one member of `crawl`'s spec declares a fixed timeout
    Effect.succeed({
      look: { run: (note) => Effect.succeed(note) },
      named: { run: (note) => Effect.succeed(note) },
      crawl: { run: (note) => Effect.succeed(note), timeout: () => Duration.minutes(5) },
    }),
});
// @ts-expect-error (g, union) one member of the spec delegates and declares replaySafe
export const eitherReplayed = Action.command(lookWithReplay);

declare const lookWithBadName: Look | (Look & { readonly name: "bad.name" });
// @ts-expect-error (name, union spec) one member of the spec carries an invalid name
export const eitherBadName = Action.query(lookWithBadName);
declare const maybeBadName: { readonly name?: "bad.name" };
// @ts-expect-error (name, optional) a name the spec may carry is still an action name
export const MaybeBadName = Action.query({
  ...maybeBadName,
  description: "x",
  input: Note,
  output: Note,
});

const add = { run: () => Effect.succeed({ count: 1 }) };
declare const withTypo:
  | { add: typeof add; list: typeof list }
  | { add: typeof add; list: typeof list; typo: typeof list };
export const unionExtra = Plugin.define(Notes, {
  // @ts-expect-error (extra, union) one member of the result has a handler for an undeclared action
  setup: () => Effect.succeed(withTypo),
});
export const genExtra = Plugin.define(Notes, {
  setup: () =>
    // @ts-expect-error (extra, gen) one return has a handler for an undeclared action
    Effect.gen(function* () {
      yield* Effect.void;
      if (maybe) return { add, list };
      return { add, list, typo: list };
    }),
});

export const looseExists = () =>
  // @ts-expect-error (error) SessionExists.session is a SessionId
  new SessionExists({ session: "S1" });
export const looseChild = () =>
  // @ts-expect-error (error) ParentNotFound.session is a SessionId
  new ParentNotFound({ session: "S1", parent: someone });
export const looseParent = () =>
  // @ts-expect-error (error) ParentNotFound.parent is a SessionId
  new ParentNotFound({ session: someone, parent: "S1" });
export const looseNotFound = () =>
  // @ts-expect-error (error) SessionNotFound.session is a SessionId
  new SessionNotFound({ session: "S1" });

export const interruptedReason = Actions.call(Notes.actions.add, { text: "buy milk" }).pipe(
  // @ts-expect-error (reason) interruption is not a reason of ActionFailed
  Effect.catchReason("ActionFailed", "Interrupted", () => Effect.succeed({ count: 0 })),
);

// @effect-diagnostics missingEffectContext:off
const Early = Plugin.api("pico/early", {});
const addMilk = Actions.call(Notes.actions.add, { text: "buy milk" });
export const setupCalls = Plugin.define(Early, {
  requires: [Notes],
  // @ts-expect-error (setup) a setup cannot call an action
  setup: () => Effect.asVoid(addMilk),
});
export const setupForks = Plugin.define(Early, {
  requires: [Notes],
  // @ts-expect-error (setup, forked) work a setup forks cannot call an action either
  setup: () => Effect.asVoid(Effect.forkScoped(Effect.forever(Effect.ignore(addMilk)))),
});
export const setupSends = Plugin.define(Early, {
  // @ts-expect-error (setup, sessions) a setup cannot reach sessions
  setup: () => Effect.asVoid(Sessions.exists(someone)),
});
export const setupFinalizerCalls = Plugin.define(Early, {
  requires: [Notes],
  // @ts-expect-error (setup, finalizer) a setup's finalizer cannot call an action
  setup: () => Effect.addFinalizer(() => Effect.ignore(addMilk)),
});
export const readWithoutOrder = Effect.asVoid(
  // @ts-expect-error (read, order) a read with options says which end its limit takes from
  Transcript.read(someone, { limit: 100 }),
);
export const delegatingTail = Plugin.define(Early, {
  setup: () =>
    Lifecycle.afterStartup(
      // @ts-expect-error (F1) a tail consumer gets no Delegate
      Stream.runForEach(Transcript.tail(Seq.make(0)), () =>
        Delegate.call("bash", { command: "ls" }),
      ),
    ),
});
// @effect-diagnostics missingEffectContext:error
export const afterStartupCalls = Plugin.define(Early, {
  requires: [Notes],
  setup: () => Lifecycle.afterStartup(Effect.forever(addMilk)),
});
// @effect-diagnostics missingEffectContext:off
export const handlerRegisters = Plugin.define(Notes, {
  setup: () =>
    // @ts-expect-error (handler) a handler cannot register or reach a provider
    Effect.succeed({
      add: {
        run: () =>
          Effect.as(Providers.register("notes", { call: () => Effect.never }), { count: 0 }),
      },
      list,
    }),
});

const Feed = Plugin.api("pico/feed", {
  actions: {
    lines: Action.query({
      description: "The lines logged after `after`, then each new line.",
      stream: true,
      input: Schema.Struct({ after: Schema.Int }),
      output: Note,
    }),
    last: Action.query({ description: "The last line logged.", output: Note }),
  },
});
const lines = { run: () => Stream.make({ text: "buy milk" }) };
const last = { run: () => Effect.succeed({ text: "buy milk" }) };

export const streamedCommand = Action.command({
  description: "Print and report each page.",
  // @ts-expect-error (stream, command) only a query streams
  stream: true,
  output: Note,
});
// @ts-expect-error (stream, timeout) a stream query has no timeout
export const timedStream = Action.query({
  description: "The lines logged after `after`, then each new line.",
  stream: true,
  timeout: Duration.minutes(5),
  output: Note,
});
export const exposedStream = Action.query({
  description: "The lines logged after `after`, then each new line.",
  stream: true,
  // @ts-expect-error (stream, expose) a stream query is never offered to the model
  expose: "eager",
  output: Note,
});
export const renderedStream = Plugin.define(Feed, {
  setup: () =>
    // @ts-expect-error (stream, render) a stream query has no render
    Effect.succeed({ lines: { ...lines, render: (note: typeof Note.Type) => note.text }, last }),
});
export const timedStreamHandler = Plugin.define(Feed, {
  setup: () =>
    // @ts-expect-error (stream, handler timeout) a stream query has no timeout
    Effect.succeed({ lines: { ...lines, timeout: () => Duration.minutes(5) }, last }),
});
export const effectStream = Plugin.define(Feed, {
  // @ts-expect-error (stream, Effect) a stream query's handler returns a Stream
  setup: () => Effect.succeed({ lines: last, last }),
});
export const streamedQuery = Plugin.define(Feed, {
  // @ts-expect-error (query, Stream) a query's handler returns an Effect
  setup: () => Effect.succeed({ lines, last: lines }),
});
declare const streaming: boolean;
const Wavering = Plugin.api("pico/wavering", {
  actions: {
    lines: Action.query({ description: "The lines logged.", stream: streaming, output: Note }),
  },
});
export const waveringStream = Plugin.define(Wavering, {
  // @ts-expect-error (stream, boolean) an action that may stream has no Effect handler
  setup: () => Effect.succeed({ lines: last }),
});
declare const linesSpec:
  | { readonly description: string; readonly output: typeof Note }
  | { readonly description: string; readonly output: typeof Note; readonly stream: true };
const Spliced = Plugin.api("pico/spliced", { actions: { lines: Action.query(linesSpec) } });
export const splicedStream = Plugin.define(Spliced, {
  // @ts-expect-error (stream, union) an action that may not stream has no Stream handler
  setup: () => Effect.succeed({ lines }),
});
// @ts-expect-error (stream, Actions.call) a plugin cannot call a stream query
export const calledStream = Actions.call(Feed.actions.lines, { after: 0 });
// @ts-expect-error (stream, Actions.find) a plugin cannot find a stream query to call
export const foundStream = Actions.find(Feed.actions.lines);
