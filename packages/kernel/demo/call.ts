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
import * as Kernel from "@pico/kernel";
import {
  Action,
  Actions,
  Hooks,
  Kernel as KernelService,
  KernelApi,
  type Outcome,
  Plugin,
} from "@pico/kernel-api";
import { dispatch } from "../../kernel-api/example/dispatch.ts";
import { todo } from "../../kernel-api/example/todo.ts";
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
      output: Schema.NumberFromString,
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

const SmtpApi = Plugin.api("acme/smtp", {});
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
          run: ({ from }) => Stream.range(1, from).pipe(Stream.map((n) => from + 1 - n)),
        },
      }),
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
          yield* say("4. a timeout: acme/jobs/sleep for 5 seconds, with a 1-second timeout");
          yield* say(
            `   ${shown(
              yield* KernelService.call(
                JobsApi.actions.sleep.name,
                { seconds: 5 },
                { timeout: Duration.seconds(1) },
              ),
            )}`,
          );
          yield* say("5. a parent that returns interrupts its child in another fiber");
          yield* say(
            `   parent: ${shown(yield* KernelService.call(JobsApi.actions.batch.name, {}))}`,
          );
          yield* say(`   child:  ${shown(yield* Deferred.await(batchChild))}`);
          yield* say("6. Actions.find on acme/mailer, which is off");
          const send = yield* Actions.find(MailerApi.actions.send);
          yield* say(`   ${Option.isNone(send) ? "None" : "Some"}`);
          yield* say("7. a subscription: acme/jobs/countdown from 3");
          const encoded = yield* Stream.runCollect(
            KernelService.subscribe(JobsApi.actions.countdown.name, { from: 3 }),
          );
          yield* say(`   Kernel.subscribe, encoded:  ${shown(encoded)}`);
          const decoded = yield* Stream.runCollect(
            Actions.subscribe(JobsApi.actions.countdown, { from: 3 }),
          );
          yield* say(`   Actions.subscribe, decoded: ${shown(decoded)}`);
          yield* say("8. the catalog");
          for (const entry of yield* KernelService.catalog)
            yield* say(
              `   ${entry.name} (${entry.kind}${entry.stream ? ", stream" : ""}) input ${shown(entry.input)}`,
            );
          yield* say("9. shutdown interrupts a call in flight: acme/jobs/sleep for 60 seconds");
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
        yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(Effect.forkIn(script, scope)));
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
            mailer,
            demo(batchChild, inFlight),
          ].map((definition) => ({
            definition,
            settings: {},
            dataDir: `/home/me/.pico/data/${definition.api.name}`,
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
