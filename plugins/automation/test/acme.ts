// The plugins that register automations. They write what their bodies do to <user>/trace, one line
// each, and a step named in <user>/hold-<step> waits until that file is gone.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as Activity from "effect/workflow/Activity";
import * as DurableClock from "effect/workflow/DurableClock";
import * as Workflow from "effect/workflow/Workflow";
import { Action, Actions, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { Automation, AutomationApi, type Cron } from "@usepico/automation/api";

const files = <A, E>(use: (fs: FileSystem.FileSystem, user: string) => Effect.Effect<A, E>) =>
  Effect.gen(function* () {
    return yield* use(yield* FileSystem.FileSystem, yield* Paths.user);
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const keyOf = ({ name }: { readonly name: string }) => name;

const trace = (line: string) =>
  Effect.flatMap(Clock.currentTimeMillis, (at) =>
    files((fs, user) => fs.writeFileString(`${user}/trace`, `${at} ${line}\n`, { flag: "a" })),
  );

const released = (step: string) =>
  files((fs, user) =>
    Effect.gen(function* () {
      while (yield* fs.exists(`${user}/hold-${step}`)) yield* Effect.sleep("10 millis");
    }),
  );

// Takes until hold-cleanup-<step> is gone, when there is one, and writes cleaning-<step> while it does.
const cleanup = (step: string) =>
  files((fs, user) => fs.exists(`${user}/hold-cleanup-${step}`)).pipe(
    Effect.flatMap((isSlow) =>
      isSlow
        ? files((fs, user) => fs.writeFileString(`${user}/cleaning-${step}`, "")).pipe(
            Effect.andThen(released(`cleanup-${step}`)),
            Effect.andThen(trace(`${step} is cleaned up`)),
          )
        : Effect.void,
    ),
  );

// A step that writes when it starts and ends, and can be held between the two, in its cleanup, and
// while it releases the resources file-<name>, in the scope of the effect, and lock-<name>, in the scope
// Effect gives the Activity.
const traced = (name: string, of = "") =>
  Activity.make({
    name,
    execute: Effect.gen(function* () {
      yield* Effect.addFinalizer(() => cleanup(`file-${name}`));
      yield* Workflow.provideScope(Effect.addFinalizer(() => cleanup(`lock-${name}`)));
      yield* trace(`${name}${of} starts`);
      yield* released(name);
      yield* trace(`${name}${of} ends`);
    }).pipe(Effect.onInterrupt(() => cleanup(name))),
  });

const queuedPayload = {
  name: Schema.String,
  group: Schema.String,
  priority: Schema.optionalKey(Schema.Finite),
  fails: Schema.optionalKey(Schema.Literals(["with its error", "with a defect"])),
};
type Queued = Schema.Struct<typeof queuedPayload>["Type"];

const queued = <Tag extends string>(tag: Tag) =>
  Workflow.make(tag, { payload: queuedPayload, idempotencyKey: keyOf, error: Schema.String });

// Runs the step work-<name> in a slot, then fails in the slot when its payload says so.
const queuedBody = ({ name, fails, ...options }: Queued) =>
  Automation.slot(
    "turn",
    options,
    Effect.andThen(
      traced(`work-${name}`),
      fails === undefined
        ? Effect.void
        : fails === "with its error"
          ? Effect.fail("not green")
          : Effect.die(new Error("no disk")),
    ),
  );

const test = { description: "For a test." };

const Tests = Workflow.make("acme/tests/run", {
  payload: { sha: Schema.String },
  idempotencyKey: ({ sha }) => sha,
  success: Schema.String,
});

export const tests = Plugin.define(Plugin.api("acme/tests", {}), {
  requires: [KernelApi, AutomationApi],
  setup: () =>
    Effect.andThen(
      Automation.define(Tests, ({ sha }) => Effect.as(traced("run-tests", ` ${sha}`), "green"), {
        description: "Runs the tests of a commit.",
        label: ({ sha }) => `commit ${sha}`,
      }),
      Automation.define(queued("acme/tests/queued"), queuedBody, test),
    ),
});

const CiApi = Plugin.api("acme/ci", {
  actions: {
    head: Action.define({
      description: "Read the head of a repo.",
      input: Schema.Struct({ repo: Schema.String }),
      output: Schema.String,
    }),
  },
});

const Check = Workflow.make("acme/ci/check", {
  payload: { repo: Schema.String },
  idempotencyKey: ({ repo }) => repo,
  success: Schema.Struct({ head: Schema.String, tests: Schema.String }),
});

const checkBody = ({ repo }: typeof Check.payloadSchema.Type) =>
  Effect.gen(function* () {
    const head = yield* Activity.make({
      name: "read-head",
      success: Schema.String,
      execute: Effect.orDie(Actions.call(CiApi.actions.head, { repo })),
    }).pipe(Check.withCompensation(() => traced("undo-head", ` ${repo}`)));
    return { head, tests: yield* Tests.execute({ sha: head }) };
  });

const Nap = Workflow.make("acme/ci/nap", {
  payload: { seconds: Schema.Int.annotate({ identifier: "Seconds" }) },
  idempotencyKey: ({ seconds }) => `${seconds}`,
});

const napBody = ({ seconds }: typeof Nap.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* traced("lie-down");
    yield* DurableClock.sleep({ name: "nap", duration: `${seconds} seconds` });
    yield* traced("wake-up");
  });

const named = { payload: { name: Schema.String }, idempotencyKey: keyOf };

// Fails with the error its schema declares.
const Deploy = Workflow.make("acme/ci/deploy", {
  ...named,
  error: Schema.Struct({ host: Schema.String, code: Schema.Int }),
});

const Broken = Workflow.make("acme/ci/broken", named);

const Flaky = Workflow.make("acme/ci/flaky", named);

const flakyBody = () =>
  Activity.make({
    name: "push",
    error: Schema.String,
    execute: Effect.flatMap(Activity.CurrentAttempt, (attempt) =>
      attempt < 3 ? Effect.fail(`refused ${attempt}`) : Effect.void,
    ),
  }).pipe(Activity.retry({ times: 5 }), Effect.orDie);

// Two steps with compensations, which run last first, then a step to interrupt it in.
const Release = Workflow.make("acme/ci/release", named);

const releaseBody = () =>
  Effect.gen(function* () {
    yield* traced("tag").pipe(Release.withCompensation(() => traced("untag")));
    yield* traced("upload").pipe(Release.withCompensation(() => traced("unpublish")));
    yield* traced("announce");
  });

// Waits for a child beside a step of its own.
const Beside = Workflow.make("acme/ci/beside", named);

const besideBody = ({ name }: typeof Beside.payloadSchema.Type) =>
  Effect.all([Tests.execute({ sha: name }), traced("lint")], {
    concurrency: "unbounded",
    discard: true,
  });

// Fails, and undoes its step in a child execution.
const Undone = Workflow.make("acme/ci/undone", named);

const undoneBody = ({ name }: typeof Undone.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* trace("the body starts");
    yield* traced("migrate").pipe(
      Undone.withCompensation(() => Effect.orDie(Effect.asVoid(Tests.execute({ sha: name })))),
    );
    yield* traced("verify");
    return yield* Effect.die(new Error("no disk"));
  });

const Outer = Workflow.make("acme/ci/outer", named);

const outerBody = ({ name }: typeof Outer.payloadSchema.Type) =>
  Effect.orDie(Undone.execute({ name }));

// Fails, and undoes its two steps, the last one first.
const Rollback = Workflow.make("acme/ci/rollback", named);

const rollbackBody = () =>
  Effect.gen(function* () {
    yield* traced("grow").pipe(Rollback.withCompensation(() => traced("shrink")));
    yield* traced("mount").pipe(Rollback.withCompensation(() => traced("unmount")));
    return yield* Effect.die(new Error("no disk"));
  });

// Starts children it does not wait for.
const Scatter = Workflow.make("acme/ci/scatter", named);

const scatterBody = ({ name }: typeof Scatter.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* Tests.execute({ sha: `${name}-linked` }, { discard: true });
    yield* Tests.execute({ sha: `${name}-detached` }, { discard: true, detached: true });
    yield* traced("watch");
  });

// Runs a child that sleeps as many seconds as the name says.
const Rest = Workflow.make("acme/ci/rest", named);

const restBody = ({ name }: typeof Rest.payloadSchema.Type) =>
  Effect.orDie(Nap.execute({ seconds: Number(name) }));

// Undoes its step with a child that sleeps as many seconds as the name says, and with a step after it.
const Unwind = Workflow.make("acme/ci/unwind", named);

const unwindBody = ({ name }: typeof Unwind.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* trace("the body starts");
    yield* traced("mount").pipe(
      Unwind.withCompensation(() =>
        Effect.andThen(Effect.orDie(Nap.execute({ seconds: Number(name) })), traced("tidy")),
      ),
    );
    yield* traced("watch");
    return yield* Effect.die(new Error("no disk"));
  });

// Runs a child between two steps, and sleeps after it.
const Relay = Workflow.make("acme/ci/relay", { ...named, success: Schema.String });

const relayBody = ({ name }: typeof Relay.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* traced("pack");
    const answer = yield* Tests.execute({ sha: name });
    yield* DurableClock.sleep({ name: "rest", duration: "60 seconds" });
    yield* traced("ship");
    return answer;
  });

// Undoes its step in an Activity that runs a child, which sleeps as many seconds as the name says.
const Revert = Workflow.make("acme/ci/revert", named);

const revertBody = ({ name }: typeof Revert.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* traced("migrate").pipe(
      Revert.withCompensation(() =>
        Activity.make({
          name: "restore",
          execute: Effect.orDie(Nap.execute({ seconds: Number(name) })),
        }),
      ),
    );
    yield* traced("watch");
    return yield* Effect.die(new Error("no disk"));
  });

// Runs a step that sleeps 2 s and then runs a child.
const Nested = Workflow.make("acme/ci/nested", named);

const nestedBody = ({ name }: typeof Nested.payloadSchema.Type) =>
  Activity.make({
    name: "outer-step",
    execute: Effect.gen(function* () {
      yield* DurableClock.sleep({ name: "settle", duration: "2 seconds" });
      yield* Effect.orDie(Tests.execute({ sha: name }));
      yield* trace("the step ends");
    }),
  });

// Holds a slot around a step with a compensation, a sleep of 2 s, a child and another step, and runs a
// step after it. It fails in the slot or after it when its payload says so.
const Merge = Workflow.make("acme/ci/merge", {
  payload: {
    name: Schema.String,
    group: Schema.String,
    fails: Schema.optionalKey(Schema.Literals(["in the slot", "after it"])),
  },
  idempotencyKey: keyOf,
});

const mergeBody = ({ name, group, fails }: typeof Merge.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* Automation.slot(
      "merge",
      { group },
      Effect.gen(function* () {
        yield* traced(`push-${name}`).pipe(Merge.withCompensation(() => traced(`revert-${name}`)));
        yield* DurableClock.sleep({ name: "settle", duration: "2 seconds" });
        yield* Tests.execute({ sha: name });
        yield* traced(`close-${name}`);
        if (fails === "in the slot") return yield* Effect.die(new Error("no disk"));
      }),
    );
    yield* traced(`note-${name}`);
    if (fails === "after it") return yield* Effect.die(new Error("no disk"));
  });

// Its first attempt fails, in the slot or after it. Its second one sleeps in the slot.
const Again = Workflow.make("acme/ci/again", {
  payload: { group: Schema.String, fails: Schema.Literals(["in the slot", "after it"]) },
  idempotencyKey: ({ group }) => group,
});

const againBody = ({ group, fails }: typeof Again.payloadSchema.Type) =>
  Effect.gen(function* () {
    const attempt = yield* Activity.CurrentAttempt;
    const failsHere = (where: typeof fails) =>
      attempt === 1 && fails === where ? Effect.fail("not green") : Effect.void;
    yield* Automation.slot(
      "turn",
      { group },
      Effect.gen(function* () {
        yield* traced(`try-${attempt}`);
        yield* failsHere("in the slot");
        if (attempt === 1) return;
        yield* DurableClock.sleep({ name: "settle", duration: "2 seconds" });
        yield* traced("close");
      }),
    );
    yield* failsHere("after it");
    yield* traced("report");
  }).pipe(Activity.retry({ times: 1 }), Effect.orDie);

// Waits for a slot after a step with a compensation, which asks for a slot of the group itself when
// its payload says so.
const Late = Workflow.make("acme/ci/late", {
  payload: {
    name: Schema.String,
    group: Schema.String,
    undoes: Schema.Literals(["in a slot", "in none"]),
  },
  idempotencyKey: keyOf,
});

const lateBody = ({ name, group, undoes }: typeof Late.payloadSchema.Type) =>
  Effect.gen(function* () {
    const undo = traced(`undo-${name}`);
    yield* traced(`prepare-${name}`).pipe(
      Late.withCompensation(() =>
        undoes === "in none" ? undo : Automation.slot("undo", { group }, undo),
      ),
    );
    yield* Automation.slot("turn", { group }, traced(`work-${name}`));
  });

// Waits for a slot beside a step or a sleep of 2 s: for the first of the two to end, or for both.
const Either = Workflow.make("acme/ci/either", {
  payload: {
    name: Schema.String,
    group: Schema.String,
    beside: Schema.Literals(["a step", "a sleep"]),
    awaits: Schema.Literals(["the first", "both"]),
  },
  idempotencyKey: keyOf,
});

const eitherBody = ({ name, group, beside, awaits }: typeof Either.payloadSchema.Type) =>
  Effect.gen(function* () {
    const work = Automation.slot("turn", { group }, traced(`work-${name}`));
    const other =
      beside === "a step"
        ? traced(`other-${name}`)
        : DurableClock.sleep({ name: "settle", duration: "2 seconds" });
    yield* awaits === "both"
      ? Effect.all([work, other], { concurrency: "unbounded", discard: true })
      : Effect.raceFirst(work, other);
    yield* traced(`note-${name}`);
  });

// Suspends when its second step fails, or when its first one is cut.
const Halt = Workflow.make("acme/ci/halt", named).annotate(Workflow.SuspendOnFailure, true);

const haltBody = () =>
  Effect.gen(function* () {
    yield* traced("mount").pipe(Halt.withCompensation(() => traced("unmount")));
    yield* Activity.make({
      name: "fill",
      execute: Effect.andThen(trace("fill starts"), Effect.die(new Error("no disk"))),
    });
  });

// Logs around and in a step, and after a sleep of 60 s.
const Talk = Workflow.make("acme/ci/talk", named);

const talkBody = () =>
  Effect.gen(function* () {
    yield* Effect.logInfo("a");
    yield* Activity.make({
      name: "speak",
      execute: Effect.andThen(Effect.logWarning("b"), released("speak")),
    });
    yield* DurableClock.sleep({ name: "breath", duration: "60 seconds" });
    yield* Effect.logInfo("c");
  });

// Logs from two branches that sleep, a retried step, an action, a compensation and a failure.
const Chatter = Workflow.make("acme/ci/chatter", named);

const chatterBody = ({ name }: typeof Chatter.payloadSchema.Type) =>
  Effect.gen(function* () {
    const branch = (seconds: number) =>
      Effect.gen(function* () {
        yield* Effect.logInfo("tick");
        yield* DurableClock.sleep({ name: `for ${seconds}`, duration: `${seconds} seconds` });
        yield* Effect.logInfo("tick", { seconds });
      });
    yield* Effect.all([branch(2), branch(4)], { concurrency: "unbounded" });
    yield* Activity.make({
      name: "fetch",
      error: Schema.String,
      execute: Effect.gen(function* () {
        const attempt = yield* Activity.CurrentAttempt;
        yield* Effect.logInfo(`try ${attempt}`);
        yield* Effect.orDie(Actions.call(CiApi.actions.head, { repo: name }));
        if (attempt === 1) return yield* Effect.fail("offline");
      }),
    }).pipe(
      Activity.retry({ times: 1 }),
      Effect.orDie,
      Chatter.withCompensation(() => Effect.logInfo("undone")),
    );
    yield* Effect.logError("no disk", Cause.fail(new Error("ENOSPC")));
    return yield* Effect.die(new Error("no disk"));
  });

// Logs what its payload says, and leaves a fiber behind that logs each second.
const Echo = Workflow.make("acme/ci/echo", {
  payload: { text: Schema.String },
  idempotencyKey: ({ text }) => text,
});

const echoBody = ({ text }: typeof Echo.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* Effect.logInfo(text);
    yield* Effect.forkDetach(
      Effect.forever(Effect.andThen(Effect.sleep("1 second"), Effect.logInfo("still here"))),
    );
  });

// Logs as many lines as its payload says.
const Flood = Workflow.make("acme/ci/flood", {
  payload: { lines: Schema.Int },
  idempotencyKey: ({ lines }) => `${lines}`,
});

const floodBody = ({ lines }: typeof Flood.payloadSchema.Type) =>
  Effect.forEach(
    Array.from({ length: lines }, (_, n) => n + 1),
    (n) => Effect.logInfo(`line ${n}`),
    { discard: true },
  );

// Runs a child, and answers what it answered after a sleep of as many days as its payload says.
const Linger = Workflow.make("acme/ci/linger", {
  payload: { sha: Schema.String, days: Schema.Int },
  idempotencyKey: ({ sha, days }) => `${sha} ${days}`,
  success: Schema.String,
});

const lingerBody = ({ sha, days }: typeof Linger.payloadSchema.Type) =>
  Effect.gen(function* () {
    const answer = yield* Tests.execute({ sha });
    yield* DurableClock.sleep({ name: "linger", duration: `${days} days` });
    return answer;
  });

// Ends with its step, which wins a race against a sleep of as many days as its payload says.
const Hurry = Workflow.make("acme/ci/hurry", {
  payload: { days: Schema.Int },
  idempotencyKey: ({ days }) => `${days}`,
});

const hurryBody = ({ days }: typeof Hurry.payloadSchema.Type) =>
  Effect.raceFirst(
    traced("hurry"),
    DurableClock.sleep({ name: "limit", duration: `${days} days` }),
  );

const Hasten = Workflow.make("acme/ci/hasten", {
  payload: { days: Schema.Int },
  idempotencyKey: ({ days }) => `${days}`,
});

const Itself = Workflow.make("acme/ci/itself", named);

// Holds a slot of its group and asks for a second one of it, so that it waits for itself.
const Nests = Workflow.make("acme/ci/nests", {
  ...named,
  payload: { name: Schema.String, group: Schema.String },
});

const nestsBody = ({ name, group }: typeof Nests.payloadSchema.Type) =>
  Automation.slot("outer", { group }, Automation.slot("inner", { group }, traced(`work-${name}`)));

const itselfBody = ({
  name,
}: typeof Itself.payloadSchema.Type): ReturnType<typeof Itself.execute> => Itself.execute({ name });

const Unlinked = Workflow.make("acme/ci/unlinked", named);

const unlinkedBody = ({ name }: typeof Unlinked.payloadSchema.Type) =>
  // The types refuse this too.
  Tests.execute({ sha: name }, { detached: true as unknown as undefined });

// Two steps, the second of which fails once.
const Pair = Workflow.make("acme/ci/pair", named);

const pairBody = () =>
  Effect.gen(function* () {
    yield* traced("pair-one");
    yield* Activity.make({
      name: "two",
      error: Schema.String,
      execute: Effect.flatMap(Activity.CurrentAttempt, (attempt) =>
        attempt === 1 ? Effect.fail("refused 1") : released("pair-two"),
      ),
    }).pipe(Activity.retry({ times: 1 }), Effect.orDie);
  });

// Runs two children, one after the other.
const Fanout = Workflow.make("acme/ci/fanout", named);

const fanoutBody = ({ name }: typeof Fanout.payloadSchema.Type) =>
  Effect.gen(function* () {
    yield* Tests.execute({ sha: `${name}-1` });
    yield* Tests.execute({ sha: `${name}-2` });
  });

// Fails with an error that has a message over two lines.
const Refused = Workflow.make("acme/ci/refused", {
  ...named,
  error: Schema.Struct({ message: Schema.String, code: Schema.Int }),
});

// Dies with a message of 5,000 characters over many lines.
const Loud = Workflow.make("acme/ci/loud", named);

const loudBody = () =>
  Effect.die(new Error(Array.from({ length: 500 }, (_, n) => `error ${n}`).join("\n")));

// Its label function says what its payload tells it to.
const Labelled = Workflow.make("acme/ci/labelled", {
  payload: {
    text: Schema.String,
    how: Schema.Literals(["text", "throws", "hostile", "wordy", "number", "child"]),
  },
  idempotencyKey: ({ text }) => text,
});

const labelledBody = ({ text, how }: typeof Labelled.payloadSchema.Type) =>
  how === "child" ? Effect.orDie(Tests.execute({ sha: text })) : Effect.void;

const labelOfPayload = ({ text, how }: typeof Labelled.payloadSchema.Type) => {
  if (how === "throws") throw new Error("no label today");
  if (how === "hostile") throw Object.create(null);
  if (how === "wordy")
    throw new Error(Array.from({ length: 500 }, (_, n) => `why ${n}`).join("\n"));
  return how === "number" ? (5 as unknown as string) : text;
};

// The crons of an automation that never change.
export const always =
  (...crons: ReadonlyArray<Cron<{ readonly repo: string }>>) =>
  () =>
    Effect.succeed(crons);

interface Timing<Payload> {
  readonly crons?: () => Effect.Effect<ReadonlyArray<Cron<Payload>>, unknown>;
  readonly cronsOn?: boolean;
}

const timed = <Payload>({ crons, cronsOn }: Timing<Payload>) => ({
  ...(crons === undefined ? {} : { crons }),
  ...(cronsOn === undefined ? {} : { cronsOn }),
});

export interface CiOptions extends Timing<{ readonly repo: string }> {
  // Gives acme/ci/check crons whose function calls acme/ci/head, to show who it runs as.
  readonly readsHead?: boolean;
  // The crons of acme/ci/nap and acme/ci/deploy.
  readonly nap?: Timing<{ readonly seconds: number }>;
  readonly deploy?: Timing<{ readonly name: string }>;
  readonly twice?: boolean;
  // What acme/ci/queued asks for instead of what is in its payload.
  readonly asks?: { readonly group: string; readonly priority: number };
}

export const ci = ({
  nap,
  deploy,
  readsHead = false,
  twice = false,
  asks,
  ...check
}: CiOptions = {}) =>
  Plugin.define(CiApi, {
    requires: [KernelApi, AutomationApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Automation.define(Check, checkBody, {
          description: "Checks a repo's head and runs its tests.",
          label: ({ repo }) => {
            if (repo === "loud") throw new Error("no label today");
            return `${repo} head`;
          },
          ...(readsHead
            ? {
                crons: () =>
                  Effect.as(Actions.call(CiApi.actions.head, { repo: "cron" }), [
                    { expression: "* * * * *", payload: () => ({ repo: "pico" }) },
                  ]),
              }
            : timed(check)),
        });
        if (twice)
          yield* Automation.define(Check, () => Effect.die(new Error("the second body")), test);
        yield* Automation.define(Nap, napBody, { ...test, ...timed(nap ?? {}) });
        yield* Automation.define(Deploy, ({ name }) => Effect.fail({ host: name, code: 7 }), {
          ...test,
          ...timed(deploy ?? {}),
        });
        yield* Automation.define(Pair, pairBody, test);
        yield* Automation.define(Fanout, fanoutBody, { ...test, label: ({ name }) => name });
        yield* Automation.define(Loud, loudBody, test);
        yield* Automation.define(
          Refused,
          () => Effect.fail({ message: "refused\nby   the host", code: 7 }),
          test,
        );
        yield* Automation.define(Labelled, labelledBody, { ...test, label: labelOfPayload });
        yield* Automation.define(Broken, () => Effect.die(new Error("no disk")), test);
        yield* Automation.define(Flaky, flakyBody, test);
        yield* Automation.define(Release, releaseBody, test);
        yield* Automation.define(Beside, besideBody, test);
        yield* Automation.define(Undone, undoneBody, test);
        yield* Automation.define(Revert, revertBody, test);
        yield* Automation.define(Outer, outerBody, test);
        yield* Automation.define(Rollback, rollbackBody, test);
        yield* Automation.define(Scatter, scatterBody, test);
        yield* Automation.define(Rest, restBody, test);
        yield* Automation.define(Unwind, unwindBody, test);
        yield* Automation.define(Relay, relayBody, test);
        yield* Automation.define(
          queued("acme/ci/queued"),
          (payload) => queuedBody({ ...payload, ...asks }),
          { ...test, label: ({ name }) => `turn of ${name}` },
        );
        yield* Automation.define(Nested, nestedBody, test);
        yield* Automation.define(Merge, mergeBody, test);
        yield* Automation.define(Again, againBody, test);
        yield* Automation.define(Late, lateBody, test);
        yield* Automation.define(Either, eitherBody, test);
        yield* Automation.define(Halt, haltBody, test);
        yield* Automation.define(Itself, itselfBody, test);
        yield* Automation.define(Nests, nestsBody, test);
        yield* Automation.define(Unlinked, unlinkedBody, test);
        yield* Automation.define(Talk, talkBody, test);
        yield* Automation.define(Chatter, chatterBody, test);
        yield* Automation.define(Echo, echoBody, test);
        yield* Automation.define(Flood, floodBody, test);
        yield* Automation.define(Linger, lingerBody, test);
        yield* Automation.define(Hurry, hurryBody, test);
        yield* Automation.define(Hasten, (payload) => Hurry.execute(payload), test);
        yield* Effect.logInfo("acme/ci is set up");
        return {
          head: {
            run: ({ repo }, call) =>
              trace(`head ${repo} for ${call.by}`).pipe(
                Effect.andThen(Effect.logInfo("the action was called")),
                Effect.andThen(released("head")),
                Effect.as(`head-of-${repo}`),
              ),
          },
        };
      }),
  });
