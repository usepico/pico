import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as Kernel from "@usepico/kernel";
import {
  Action,
  ActionFailed,
  Actions,
  Decision,
  Hook,
  Hooks,
  Kernel as KernelService,
  KernelApi,
  type Outcome,
  Plugin,
} from "@usepico/kernel-api";
import { dispatch } from "../../kernel-api/example/dispatch.ts";
import { todo } from "../../kernel-api/example/todo.ts";
import { TodoApi } from "../../kernel-api/example/todo-api.ts";
import { todoStats } from "../../kernel-api/example/todo-stats.ts";
import { todoTidy } from "../../kernel-api/example/todo-tidy.ts";

const JobsApi = Plugin.api("acme/jobs", {
  actions: {
    sleep: Action.command({
      description: "Sleep for the given seconds, then say so.",
      input: Schema.Struct({ seconds: Schema.Int }),
      output: Schema.String,
    }),
    batch: Action.command({
      description: "Start a 60-second sleep under this call from another fiber, then return.",
      output: Schema.String,
    }),
    countdown: Action.query({
      description: "Count down from the given number to 1.",
      stream: true,
      input: Schema.Struct({ from: Schema.Int }),
      output: Schema.FiniteFromString,
    }),
  },
});

const MailerApi = Plugin.api("acme/mailer", {
  actions: {
    send: Action.command({
      description: "Send a mail.",
      input: Schema.Struct({ to: Schema.String }),
      output: Schema.String,
    }),
  },
});

const NotesApi = Plugin.api("acme/notes", {
  actions: {
    save: Action.command({
      description: "Save a note with the given text, and return the text it saved.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.String,
    }),
  },
  hooks: {
    "before-save": Hook.define({
      description:
        "Runs with a note's text before the note is saved. A handler may rewrite the text; a handler that fails stops the save.",
      value: Schema.String,
      onFailure: "fail",
    }),
  },
});

const RedactApi = Plugin.api("acme/redact", {});

const SmtpApi = Plugin.api("acme/smtp", {});
const GuardApi = Plugin.api("acme/guard", {});
const DemoApi = Plugin.api("acme/demo", {});

const started = Effect.runSync(Clock.currentTimeMillis);
const say = (line: string) =>
  Effect.flatMap(Clock.currentTimeMillis, (now) =>
    Console.log(`+${((now - started) / 1000).toFixed(1).padStart(4)}s  ${line}`),
  );
const shown = (value: unknown) => JSON.stringify(value);

const jobs = (batchChild: Deferred.Deferred<Outcome>) =>
  Plugin.define(JobsApi, {
    requires: [KernelApi],
    setup: () =>
      Effect.succeed({
        sleep: {
          run: ({ seconds }) =>
            Effect.as(Effect.sleep(Duration.seconds(seconds)), `slept ${seconds}s`),
        },
        batch: {
          run: (_input, call) =>
            Effect.gen(function* () {
              yield* Effect.forkDetach(
                Effect.flatMap(
                  KernelService.call(JobsApi.actions.sleep.name, { seconds: 60 }, { under: call }),
                  (outcome) => Deferred.succeed(batchChild, outcome),
                ),
              );
              yield* Effect.sleep("100 millis");
              return "batch returned";
            }),
        },
        countdown: {
          run: ({ from }) =>
            Effect.succeed(Stream.range(1, from).pipe(Stream.map((n) => from + 1 - n))),
        },
      }),
  });

const textOf = Schema.decodeUnknownOption(Schema.Struct({ text: Schema.String }));

const guard = Plugin.define(GuardApi, {
  setup: () =>
    Hooks.on(
      KernelApi.hooks["action-call"],
      (value) => {
        const { call, decision } = value;
        if (call.action !== TodoApi.actions.add.name || decision._tag !== "Continue")
          return Effect.succeed(value);
        const text = Option.match(textOf(decision.input), {
          onNone: () => "",
          onSome: (input) => input.text,
        });
        if (text.includes("rm -rf"))
          return Effect.succeed({ call, decision: Decision.block("a todo may not hold rm -rf") });
        if (text === "throw") throw new Error("the guard's rule file is missing");
        if (text === "slow") return Effect.as(Effect.never, value);
        return Effect.succeed(value);
      },
      { stage: "extend", timeout: Duration.seconds(1) },
    ),
});

const notes = Plugin.define(NotesApi, {
  setup: () =>
    Effect.succeed({
      save: {
        run: ({ text }) =>
          Effect.mapError(
            Hooks.run(NotesApi.hooks["before-save"], text, { plugins: "all" }),
            (error) => ActionFailed.failed(error.message),
          ),
      },
    }),
});

const redacted = (text: string) =>
  text.includes("password")
    ? Effect.fail("the redaction rules are missing")
    : Effect.succeed(text.replaceAll(/\d{4}-\d{4}/gu, "****-****"));

const redact = Plugin.define(RedactApi, {
  setup: () => Hooks.on(NotesApi.hooks["before-save"], redacted, { stage: "filter" }),
});

const mailer = Plugin.define(MailerApi, {
  requires: [SmtpApi],
  setup: () => Effect.succeed({ send: { run: ({ to }) => Effect.succeed(`sent to ${to}`) } }),
});

const demo = (batchChild: Deferred.Deferred<Outcome>, inFlight: Deferred.Deferred<void>) =>
  Plugin.define(DemoApi, {
    requires: [KernelApi, JobsApi],
    setup: () =>
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
        const script = Effect.gen(function* () {
          yield* say("1. a successful call: acme/todo-stats/count calls acme/todo/list");
          yield* say(`   ${shown(yield* KernelService.call("acme/todo-stats/count", {}))}`);
          yield* say("2. an unknown name");
          yield* say(`   ${shown(yield* KernelService.call("acme/todo/remove", { id: 1 }))}`);
          yield* say("3. a bad input");
          yield* say(`   ${shown(yield* KernelService.call("acme/todo/add", { text: 42 }))}`);
          yield* say(
            "4. a plugin-defined hook: acme/todo-tidy tidies the text acme/todo/add stores, and acme/todo/changes emits the todo",
          );
          const change = yield* Effect.scoped(
            Effect.gen(function* () {
              const changes = yield* KernelService.subscribe(TodoApi.actions.changes.name, {});
              yield* say(
                `   ${shown(yield* KernelService.call(TodoApi.actions.add.name, { text: "  buy   milk  " }))}`,
              );
              return yield* Stream.runHead(changes);
            }),
          );
          yield* say(`   changes: ${shown(Option.getOrNull(change))}`);
          yield* say(
            '5. a plugin-defined hook with onFailure: "fail": acme/redact rewrites the text acme/notes/save saves, and its failure fails the save',
          );
          yield* say(
            `   ${shown(yield* KernelService.call(NotesApi.actions.save.name, { text: "card 1234-5678" }))}`,
          );
          yield* say(
            `   ${shown(yield* KernelService.call(NotesApi.actions.save.name, { text: "my password" }))}`,
          );
          yield* say("6. acme/guard blocks a todo that holds rm -rf");
          yield* say(
            `   ${shown(yield* KernelService.call(TodoApi.actions.add.name, { text: "rm -rf ~" }))}`,
          );
          yield* say("7. acme/guard's handler throws on the text throw");
          yield* say(
            `   ${shown(yield* KernelService.call(TodoApi.actions.add.name, { text: "throw" }))}`,
          );
          yield* say("8. acme/guard's handler runs past its 1-second timeout on the text slow");
          yield* say(
            `   ${shown(yield* KernelService.call(TodoApi.actions.add.name, { text: "slow" }))}`,
          );
          yield* say("9. a timeout: acme/jobs/sleep for 5 seconds, with a 1-second timeout");
          yield* say(
            `   ${shown(
              yield* KernelService.call(
                JobsApi.actions.sleep.name,
                { seconds: 5 },
                { timeout: Duration.seconds(1) },
              ),
            )}`,
          );
          yield* say("10. a parent that returns interrupts its child in another fiber");
          yield* say(
            `   parent: ${shown(yield* KernelService.call(JobsApi.actions.batch.name, {}))}`,
          );
          yield* say(`   child:  ${shown(yield* Deferred.await(batchChild))}`);
          yield* say("11. Actions.find on acme/mailer, which is off");
          const send = yield* Actions.find(MailerApi.actions.send);
          yield* say(`   ${Option.isNone(send) ? "None" : "Some"}`);
          yield* say("12. a subscription: acme/jobs/countdown from 3");
          const encoded = yield* Effect.scoped(
            Effect.flatMap(
              KernelService.subscribe(JobsApi.actions.countdown.name, { from: 3 }),
              Stream.runCollect,
            ),
          );
          yield* say(`   Kernel.subscribe, encoded:  ${shown(encoded)}`);
          const decoded = yield* Effect.scoped(
            Effect.flatMap(
              Actions.subscribe(JobsApi.actions.countdown, { from: 3 }),
              Stream.runCollect,
            ),
          );
          yield* say(`   Actions.subscribe, decoded: ${shown(decoded)}`);
          yield* say("13. the catalog");
          for (const entry of yield* KernelService.catalog)
            yield* say(
              `   ${entry.name} (${entry.kind}${entry.stream ? ", stream" : ""}) input ${shown(entry.input)}`,
            );
          yield* say("14. shutdown interrupts a call in flight: acme/jobs/sleep for 60 seconds");
          const sleeping = yield* Effect.forkChild(
            Effect.uninterruptible(
              Effect.flatMap(
                KernelService.call(JobsApi.actions.sleep.name, { seconds: 60 }),
                (outcome) => say(`   ${shown(outcome)}`),
              ),
            ),
          );
          yield* Deferred.succeed(inFlight, undefined);
          yield* Fiber.await(sleeping);
        }).pipe(Effect.catch((error) => say(`the demo failed: ${error.message}`)));
        const start = () => Effect.asVoid(Effect.forkIn(script, scope));
        yield* Hooks.on(KernelApi.hooks.started, start, { stage: "extend" });
      }),
  });

const quiet = Logger.layer([
  Logger.make<unknown, void>(({ logLevel, message }) => {
    if (logLevel === "Warn" || logLevel === "Error")
      Effect.runSync(
        Console.log(`        log: ${String(Array.isArray(message) ? message[0] : message)}`),
      );
  }),
]);

const main = Effect.gen(function* () {
  const batchChild = yield* Deferred.make<Outcome>();
  const inFlight = yield* Deferred.make<void>();
  yield* Effect.scoped(
    Effect.gen(function* () {
      yield* Layer.build(
        Kernel.layer({
          plugins: [
            todo,
            todoTidy,
            todoStats,
            dispatch,
            jobs(batchChild),
            guard,
            notes,
            redact,
            mailer,
            demo(batchChild, inFlight),
          ].map((definition) => ({
            definition,
            settings: {},
            paths: { data: `/data/${definition.api.name}`, user: "/user", homedir: "/home/me" },
          })),
        }),
      );
      yield* Deferred.await(inFlight);
      yield* Effect.sleep("100 millis");
      yield* say("   closing the kernel's scope");
    }),
  );
  yield* say("   shutdown returned");
});

await Effect.runPromise(main.pipe(Effect.provide(quiet)));
