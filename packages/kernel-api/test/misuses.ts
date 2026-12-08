import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import {
  Action,
  Actions,
  type AnyAction,
  Decision,
  Hook,
  Hooks,
  Kernel,
  Lifecycle,
  Plugin,
  type PluginId,
} from "@pico/kernel-api";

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
    lines: Action.query({
      description: "Each note as it is added.",
      stream: true,
      output: Note,
    }),
  },
  hooks: { added: Hook.define(Note) },
});

const Job = Plugin.api("pico/job", {
  actions: {
    wait: Action.query({
      description: "Wait until the running jobs end, or until `seconds` pass.",
      input: Schema.Struct({ seconds: Schema.Int }),
      output: Schema.Array(Schema.String),
    }),
    lines: Action.query({
      description: "Each line the running jobs print.",
      stream: true,
      output: Schema.Struct({ line: Schema.String }),
    }),
  },
  hooks: { ended: Hook.define(Schema.String) },
});

const Digest = Plugin.api("pico/digest", {
  actions: {
    send: Action.command({
      description: "Send the digest.",
      output: Schema.Struct({ sent: Schema.Int }),
    }),
    feed: Action.query({
      description: "Each line of the digest as it is written.",
      stream: true,
      output: Note,
    }),
  },
});

const add = { run: () => Effect.succeed({ count: 1 }) };
const list = { run: () => Effect.succeed([{ text: "buy milk" }]) };
const lines = { run: () => Stream.make({ text: "buy milk" }) };
const sent = { run: () => Effect.succeed({ sent: 1 }) };
const feed = { run: () => Stream.make({ text: "buy milk" }) };

const waitForJobs = Actions.call(Job.actions.wait, { seconds: 1 });

// @effect-diagnostics missingEffectContext:off
export const handlerCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, handler) `send` calls pico/job, which is not in requires
    Effect.succeed({ send: { run: () => Effect.as(waitForJobs, { sent: 1 }) }, feed }),
});

export const hookCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Hooks.on) a hook handler calls pico/job, which is not in requires
    Effect.as(
      Hooks.on(Notes.hooks.added, (note) => Effect.as(waitForJobs, note)),
      { send: sent, feed },
    ),
});

export const actionCallHookCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, actionCall.on) an action.call handler calls pico/job, which is not in requires
    Effect.as(
      Hooks.actionCall.on((_call, input) => Effect.as(waitForJobs, Decision.continue(input))),
      { send: sent, feed },
    ),
});

export const afterStartupCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, afterStartup) work after startup calls pico/job, which is not in requires
    Effect.as(Lifecycle.afterStartup(Effect.ignore(waitForJobs)), { send: sent, feed }),
});

export const setupCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, setup) a setup that calls pico/job fails, on Actions as well as on requires
    Effect.as(waitForJobs, { send: sent, feed }),
});

export const subscribesUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, subscribe) `feed` follows pico/job's lines, and pico/job is not in requires
    Effect.succeed({
      send: sent,
      feed: {
        run: () =>
          Actions.subscribe(Job.actions.lines, {}).pipe(Stream.map(({ line }) => ({ text: line }))),
      },
    }),
});

declare const widenedWait: Omit<typeof Job.actions.wait, "plugin"> & { readonly plugin: PluginId };
export const callsWidened = Plugin.define(Digest, {
  requires: [Job],
  setup: () =>
    // @ts-expect-error (requires, widened) an action whose plugin id is any PluginId is in no requires
    Effect.succeed({
      send: { run: () => Effect.as(Actions.call(widenedWait, { seconds: 1 }), { sent: 1 }) },
      feed,
    }),
});

export const actionsInstanceCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Actions instance) `send` calls pico/job through the Actions service
    Effect.succeed({
      send: {
        run: () =>
          Effect.gen(function* () {
            const actions = yield* Actions;
            yield* actions.call(Job.actions.wait, { seconds: 1 });
            return { sent: 1 };
          }),
      },
      feed,
    }),
});

export const actionsInstanceSubscribesUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Actions instance subscribe) `feed` follows pico/job through the Actions service
    Effect.succeed({
      send: sent,
      feed: {
        run: () =>
          Stream.unwrap(
            Effect.map(Actions, (actions) => actions.subscribe(Job.actions.lines, {})),
          ).pipe(Stream.map(({ line }) => ({ text: line }))),
      },
    }),
});

export const hooksInstanceCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Hooks instance) a hook handler registered through the Hooks service calls pico/job
    Effect.gen(function* () {
      const hooks = yield* Hooks;
      yield* hooks.on(Notes.hooks.added, (note) => Effect.as(waitForJobs, note));
      return { send: sent, feed };
    }),
});

export const actionCallInstanceCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Hooks instance actionCall) an action.call handler registered through the Hooks service calls pico/job
    Effect.gen(function* () {
      const hooks = yield* Hooks;
      yield* hooks.actionCall.on((_call, input) =>
        Effect.as(waitForJobs, Decision.continue(input)),
      );
      return { send: sent, feed };
    }),
});

export const lifecycleInstanceCallsUndeclared = Plugin.define(Digest, {
  requires: [Notes],
  setup: () =>
    // @ts-expect-error (requires, Lifecycle instance) work registered through the Lifecycle service calls pico/job
    Effect.gen(function* () {
      const lifecycle = yield* Lifecycle;
      yield* lifecycle.afterStartup(Effect.ignore(waitForJobs));
      return { send: sent, feed };
    }),
});

const callsJob = { run: () => Effect.as(waitForJobs, { sent: 1 }) };
const wideRequires: Array<typeof Notes | typeof Job> = [Notes];
export const requiresWide = Plugin.define(Digest, {
  // @ts-expect-error (requires, wide) an array type cannot say which plugins it holds
  requires: wideRequires,
  setup: () => Effect.succeed({ send: callsJob, feed }),
});

declare const notesOrJob: typeof Notes | typeof Job;
export const requiresUnion = Plugin.define(Digest, {
  // @ts-expect-error (requires, union) an element that may be either plugin proves neither
  requires: [notesOrJob],
  setup: () => Effect.succeed({ send: callsJob, feed }),
});

declare const notesOrBoth: readonly [typeof Notes] | readonly [typeof Notes, typeof Job];
export const requiresTupleUnion = Plugin.define(Digest, {
  // @ts-expect-error (requires, tuple union) a requires that may or may not hold a plugin proves nothing
  requires: notesOrBoth,
  setup: () => Effect.succeed({ send: callsJob, feed }),
});

declare const someId: string;
const Dynamic = Plugin.api(someId, {
  actions: {
    send: Action.command({ description: "Send.", output: Schema.Struct({ sent: Schema.Int }) }),
  },
});
// @ts-expect-error (requires, dynamic id) a plugin whose id is any string could be any plugin
export const dynamicId = Plugin.define(Dynamic, {
  setup: () => Effect.succeed({ send: callsJob }),
});

declare const jobLikeId: `pico/jo${string}`;
const JobLike = Plugin.api(jobLikeId, {
  actions: {
    send: Action.command({ description: "Send.", output: Schema.Struct({ sent: Schema.Int }) }),
  },
});
// @ts-expect-error (requires, id pattern) a plugin whose id is a pattern could be pico/job
export const patternId = Plugin.define(JobLike, {
  setup: () => Effect.succeed({ send: callsJob }),
});
export const requiresPatternId = Plugin.define(Digest, {
  // @ts-expect-error (requires, id pattern) a required plugin whose id is a pattern proves no plugin
  requires: [JobLike],
  setup: () => Effect.succeed({ send: callsJob, feed }),
});
// @effect-diagnostics missingEffectContext:error

// @effect-diagnostics missingEffectContext:off
export const hookNeedsLifecycle = Hooks.on(Job.hooks.ended, (line) =>
  // @ts-expect-error (hook services) a hook handler gets the handler services, not Lifecycle
  Effect.as(Lifecycle.afterStartup(Effect.void), line),
);
export const decisionNeedsLifecycle = Hooks.actionCall.on((_call, input) =>
  // @ts-expect-error (actionCall services) an action.call handler gets the handler services, not Lifecycle
  Effect.as(Lifecycle.afterStartup(Effect.void), Decision.continue(input)),
);
export const workNeedsLifecycle = Lifecycle.afterStartup(
  // @ts-expect-error (afterStartup services) work after startup gets the handler services, not Lifecycle
  Lifecycle.afterStartup(Effect.void),
);
// @effect-diagnostics missingEffectContext:error

export const optionalDependency = Plugin.define(Digest, {
  // @ts-expect-error (optional) `optional` is gone; Actions.find needs no declaration
  optional: [Job],
  setup: () => Effect.succeed({ send: sent, feed }),
});
const withOptional = { optional: [Job], setup: () => Effect.succeed({ send: sent, feed }) };
// @ts-expect-error (optional, variable) options held in a variable cannot carry `optional` either
export const optionalInVariable = Plugin.define(Digest, withOptional);

export const exposed = Action.query({
  description: "List the notes.",
  // @ts-expect-error (agent field) the loop, not the spec, decides what the model sees
  expose: "eager",
  output: Schema.Array(Note),
});

export const sessioned = Action.query({
  description: "List the notes.",
  // @ts-expect-error (agent field) a spec has no session
  session: true,
  output: Schema.Array(Note),
});

export const replayed = Action.command({
  description: "Add a note.",
  // @ts-expect-error (agent field) recovery reruns queries and never commands
  replaySafe: true,
  input: Note,
  output: Note,
});

export const delegating = Action.command({
  description: "Run code that calls actions by name.",
  // @ts-expect-error (agent field) any handler may nest calls with `under`
  delegates: true,
  input: Schema.Struct({ code: Schema.String }),
  output: Schema.Struct({ stdout: Schema.String }),
});

export const missingHandler = Plugin.define(Notes, {
  // @ts-expect-error (a) setup returns no handler for `add`
  setup: () => Effect.succeed({ list, lines }),
});

export const misnamedHandler = Plugin.define(Notes, {
  // @ts-expect-error (b) handlers are keyed by `add`, not by the action name `notes_add`
  setup: () => Effect.succeed({ notes_add: add, list, lines }),
});
// @ts-expect-error (b) the derived name is `notes_add`
export const addName: "notes-add" = Notes.actions.add.name;

const Empty = Plugin.api("pico/empty", {});
export const emptyExtra = Plugin.define(Empty, {
  setup: () =>
    // @ts-expect-error (extra, no actions) a plugin with no actions returns no handler
    Effect.succeed({ add }),
});
export const extraHandler = Plugin.define(Notes, {
  setup: () =>
    // @ts-expect-error (extra) a handler for an undeclared action never runs
    Effect.succeed({ add, list, lines, typo: list }),
});

export const misfedFind = Actions.find(Job.actions.wait).pipe(
  Effect.flatMap(
    Option.match({
      onNone: () => Effect.succeed([]),
      // @ts-expect-error (F3) `job_wait` takes `seconds`, also when found through Actions.find
      onSome: (wait) => wait({ secs: 60 }),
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
export const slowHook = Hooks.on(
  Notes.hooks.added,
  Effect.succeed,
  // @ts-expect-error (e) HandlerOptions.timeout is a Duration
  { timeout: 10_000 },
);

export const timedRun = Hooks.run(
  Notes.hooks.added,
  { text: "x" },
  // @ts-expect-error (run) Hooks.run takes no options
  { timeout: Duration.seconds(1) },
);

declare const maybeTimeout: { readonly timeout?: Duration.Duration };
declare const maybeName: { readonly name?: string };

const Maybe = Plugin.api("pico/maybe", {
  actions: {
    crawl: Action.command({
      ...maybeTimeout,
      description: "Crawl a site.",
      input: Schema.Struct({ url: Schema.String }),
      output: Schema.Struct({ pages: Schema.Int }),
    }),
    find: Action.query({ ...maybeName, description: "Find a note.", input: Note, output: Note }),
  },
});
// @ts-expect-error (b, widened) `find` may carry its own name
export const maybeFindName: "maybe_find" = Maybe.actions.find.name;
export const maybeDoubleTimeout = Plugin.define(Maybe, {
  setup: () =>
    // @ts-expect-error (S7, widened) `crawl` may declare a fixed timeout in api.ts
    Effect.succeed({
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
      lines,
    }),
});

export const outcomeDecision = Hooks.actionCall.on((_call, input) =>
  // @ts-expect-error (i) a handler decides; the kernel makes the outcome
  Effect.succeed({ _tag: "Success", output: input }),
);
export const wrongListener = Hooks.on(Notes.hooks.added, (note) =>
  // @ts-expect-error (S3) a listener returns the hook's value type
  Effect.succeed(note.text.length),
);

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

const sendAction = Action.command({ description: "Send.", output: Schema.String });
const waitAction = Action.query({ description: "Wait.", output: Schema.String });
declare const sendOrWait:
  | { readonly send: typeof sendAction }
  | { readonly wait: typeof waitAction };
export const UnionActions = Plugin.api("pico/union-actions", {
  // @ts-expect-error (key, union) an action map that may hold either action binds neither
  actions: sendOrWait,
});
declare const sendOrBoth:
  | { readonly send: typeof sendAction }
  | { readonly send: typeof sendAction; readonly wait: typeof waitAction };
export const OverlappingActions = Plugin.api("pico/overlapping-actions", {
  // @ts-expect-error (key, overlapping union) a map that may or may not hold `wait` binds only `send`
  actions: sendOrBoth,
});
declare const anyActions: Record<string, typeof sendAction>;
export const IndexedActions = Plugin.api("pico/indexed-actions", {
  // @ts-expect-error (key, index) a map with any string key names no action to handle
  actions: anyActions,
});
const lineHook = Hook.define(Schema.String);
declare const addedOrEnded:
  | { readonly added: typeof lineHook }
  | { readonly ended: typeof lineHook };
export const UnionHooks = Plugin.api("pico/union-hooks", {
  // @ts-expect-error (hook-key, union) a hook map that may hold either hook binds neither
  hooks: addedOrEnded,
});

const Report = Plugin.api("pico/report", {
  actions: {
    write: Action.command({
      description: "Write the report.",
      timeout: Duration.minutes(30),
      output: Schema.Struct({ reported: Schema.Int }),
    }),
  },
});
export const doubleTimeout = Plugin.define(Report, {
  setup: () =>
    // @ts-expect-error (S7) `write` declares a fixed timeout in api.ts
    Effect.succeed({
      write: { run: () => Effect.succeed({ reported: 0 }), timeout: () => Duration.minutes(5) },
    }),
});

interface Look {
  readonly description: string;
  readonly input: typeof Note;
  readonly output: typeof Note;
}
declare const lookWithName: Look | (Look & { readonly name: "renamed" });
declare const lookWithTimeout: Look | (Look & { readonly timeout: Duration.Duration });

const Either = Plugin.api("pico/either", {
  actions: {
    named: Action.query(lookWithName),
    crawl: Action.command(lookWithTimeout),
  },
});
// @ts-expect-error (b, union) one member of `named`'s spec carries its own name
export const eitherName: "either_named" = Either.actions.named.name;
export const eitherDoubleTimeout = Plugin.define(Either, {
  setup: () =>
    // @ts-expect-error (S7, union) one member of `crawl`'s spec declares a fixed timeout
    Effect.succeed({
      named: { run: (note) => Effect.succeed(note) },
      crawl: { run: (note) => Effect.succeed(note), timeout: () => Duration.minutes(5) },
    }),
});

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
declare const lookWithExpose: Look | (Look & { readonly expose: "eager" });
// @ts-expect-error (agent field, union) one member of the spec carries an agent field
export const eitherExposed = Action.query(lookWithExpose);

declare const maybe: boolean;
declare const withTypo:
  | { add: typeof add; list: typeof list; lines: typeof lines }
  | { add: typeof add; list: typeof list; lines: typeof lines; typo: typeof list };
export const unionExtra = Plugin.define(Notes, {
  // @ts-expect-error (extra, union) one member of the result has a handler for an undeclared action
  setup: () => Effect.succeed(withTypo),
});
export const genExtra = Plugin.define(Notes, {
  setup: () =>
    // @ts-expect-error (extra, gen) one return has a handler for an undeclared action
    Effect.gen(function* () {
      yield* Effect.void;
      if (maybe) return { add, list, lines };
      return { add, list, lines, typo: list };
    }),
});

export const interruptedReason = Actions.call(Notes.actions.add, { text: "buy milk" }).pipe(
  // @ts-expect-error (reason) interruption is not a reason of ActionFailed
  Effect.catchReason("ActionFailed", "Interrupted", () => Effect.succeed({ count: 0 })),
);

// @effect-diagnostics missingEffectContext:off
const Early = Plugin.api("pico/early", {});
const addMilk = Actions.call(Notes.actions.add, { text: "buy milk" });
export const setupCalls = Plugin.define(Early, {
  requires: [Notes],
  // @ts-expect-error (setup) a setup cannot call an action, even of a plugin it requires
  setup: () => Effect.asVoid(addMilk),
});
export const setupForks = Plugin.define(Early, {
  requires: [Notes],
  // @ts-expect-error (setup, forked) work a setup forks cannot call an action either
  setup: () => Effect.asVoid(Effect.forkScoped(Effect.forever(Effect.ignore(addMilk)))),
});
export const setupFinalizerCalls = Plugin.define(Early, {
  requires: [Notes],
  // @ts-expect-error (setup, finalizer) a setup's finalizer cannot call an action
  setup: () => Effect.addFinalizer(() => Effect.ignore(addMilk)),
});
export const setupCallsByName = Plugin.define(Early, {
  // @ts-expect-error (setup, Kernel) a setup cannot call an action by name
  setup: () => Effect.asVoid(Kernel.call("notes_add", { text: "buy milk" })),
});
// @effect-diagnostics missingEffectContext:error
export const afterStartupCalls = Plugin.define(Early, {
  requires: [Notes],
  setup: () => Lifecycle.afterStartup(Effect.forever(addMilk)),
});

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
const Feed = Plugin.api("pico/feed", {
  actions: {
    lines: Action.query({ description: "Each note as it is added.", stream: true, output: Note }),
    last: Action.query({ description: "The last note added.", output: Note }),
  },
});
const last = { run: () => Effect.succeed({ text: "buy milk" }) };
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
// @ts-expect-error (stream, Actions.call) Actions.call cannot call a stream query
export const calledStream = Actions.call(Notes.actions.lines, {});
// @ts-expect-error (stream, Actions.find) Actions.find cannot find a stream query to call
export const foundStream = Actions.find(Notes.actions.lines);
// @ts-expect-error (stream, Actions.subscribe) Actions.subscribe follows only a stream query
export const subscribedQuery = Actions.subscribe(Notes.actions.list, {});

declare const loose: AnyAction;
// @ts-expect-error (AnyAction) an action that may stream is not callable
export const calledLoose = Actions.call(loose, {});
