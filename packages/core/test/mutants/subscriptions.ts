const tests = "packages/core/src/subscription.test.ts";
const source = "packages/core/src/subscription.ts";
const client = "packages/core/src/client.ts";
const owners = "packages/core/src/subscriptions.ts";
const lifetime = "packages/core/src/subscription-lifetime.test.ts";
const paused = "stops at shutdown a subscription whose consumer is not pulling";
const late = "never starts the handler of a subscription that arrives once the core has shut down";
const pulledOnDemand = "pulls the handler only when the consumer pulls";
const repulled =
  "gives the pull after an interrupted pull the item the interrupted pull was waiting for";
const decoder = "ends with Failed and logs it when the input decoder dies";
const released = "keeps a subscription a call until its handler's resources are released";
const ruled = "runs a call from a handler's release through the action.call rules";
const releases = "packages/core/src/subscription-release.test.ts";
const detached =
  "const owner = yield* Effect.forkDetach(served(stream, services, link, demands), { startImmediately: true }).pipe(";
const runInSet =
  "const owner = yield* FiberSet.run(owners, served(stream, services, link, demands)).pipe(";
const scoped = "  }).pipe(\n    Effect.scoped,\n";
const ownServices = "    withOwnServices(services),\n  );\n";
const ownerContext =
  "    Effect.scoped,\n    Effect.ensuring(Deferred.succeed(link.returned, undefined)),\n    Effect.provideService(CallChain, link),\n";
const pullContext =
  "    Effect.provideService(CallChain, link),\n    Effect.scoped,\n    Effect.ensuring(Deferred.succeed(link.returned, undefined)),\n";
const ownerEnd = "ended = Exit.isSuccess(exit) ? exit.value : Exit.failCause(exit.cause);";
const cleanEnd = "ended = Exit.isSuccess(exit) ? exit.value : Exit.fail(Cause.Done());";
const causeType = 'import type * as Cause from "effect/Cause";';
const causeValue = 'import * as Cause from "effect/Cause";';
const catchDefects =
  "    Stream.catchCauseIf(Cause.hasDies, (cause) =>\n      Stream.fromEffect(Effect.flatMap(died(call, entry, cause), raised)),\n    ),\n";
const streams = "streams a stream query's items in order";
const rules = "runs the action.call rules once before the handler starts";
const ends = "ends with Failed and logs it when an item does not fit";
const interrupts = "stops the handler when the client interrupts";
const shutdown = "ends an open subscription with an interrupt, not a clean end";
const callable = "      if (entry.stream)\n        return failure(";
const uncallable = "      if (entry.action.name === undefined)\n        return failure(";

export default [
  {
    id: "a subscription's items skip the output schema",
    file: source,
    find: "const encoded = yield* Schema.encodeUnknownEffect(entry.action.output)(item);",
    replace: "const encoded = item as Schema.Json;",
    catcher: { test: tests, title: streams },
  },
  {
    id: "an item its output schema rejects ends the subscription without a log",
    file: source,
    find: "      logged(call, entry, error, `${call.action} streamed an item its schema rejects`),",
    replace:
      '      Effect.succeed(failure("failed", `${call.action} streamed an item its schema rejects`)),',
    catcher: { test: tests, title: ends },
  },
  {
    id: "an item that is not JSON reaches the client",
    file: source,
    find: "    if (!isJson(encoded))\n",
    replace: "    if (false)\n",
    catcher: { test: tests, title: ends },
  },
  {
    id: "a stream handler's defect reaches the client as a defect",
    file: source,
    find: catchDefects,
    replace: "",
    catcher: { test: tests, title: ends },
  },
  {
    id: "an input decoder's defect reaches the client as a defect",
    file: source,
    find: catchDefects,
    replace: "",
    catcher: { test: tests, title: decoder },
  },
  {
    id: "a defect while a subscription opens ends it without a log",
    file: source,
    find: "Effect.flatMap(died(call, entry, cause), raised)",
    replace: 'raised(failure("failed", (Cause.squash(cause) as Error).message))',
    catcher: { test: tests, title: decoder },
  },
  {
    id: "a stream handler's ActionFailed keeps its reason",
    file: source,
    find: "        Stream.catch((error) => Stream.fromEffect(raised(handlerFailure(error)))),\n",
    replace: "",
    catcher: { test: tests, title: "ends with Failed and the handler's message" },
  },
  {
    id: "a subscription skips the action.call rules",
    file: client,
    find: "subscription(entry, actionCall, { call, input })",
    replace: "subscription(entry, [], { call, input })",
    catcher: { test: tests, title: rules },
  },
  {
    id: "a stream handler gets the input from before the action.call rules",
    file: source,
    find: "Schema.decodeEffect(action.input)(decision.input,",
    replace: "Schema.decodeEffect(action.input)(input,",
    catcher: { test: tests, title: rules },
  },
  {
    id: "a Block ends a subscription with Failed",
    file: source,
    find: 'return refused("denied", decision.message);',
    replace: 'return refused("failed", decision.message);',
    catcher: { test: tests, title: rules },
  },
  {
    id: "a subscription to an unknown name ends as if the stream were done",
    file: client,
    find: "if (entry === undefined) return Stream.fromEffect(raised(unknown(action)));",
    replace: "if (entry === undefined) return Stream.empty;",
    catcher: { test: tests, title: "refuses with Invalid a name no plugin registered" },
  },
  {
    id: "a client subscribes to an action that does not stream",
    file: source,
    find: "      if (!entry.stream)\n",
    replace: "      if (entry.action.name === undefined)\n",
    catcher: { test: tests, title: "refuses with Invalid an action that does not stream" },
  },
  {
    id: "a subscription to a session action runs without a session",
    file: source,
    find: "if (action.session && call.session === undefined)",
    replace: "if (false)",
    catcher: { test: tests, title: "refuses with Invalid an action that needs a session" },
  },
  {
    id: "a subscription drops extra input fields",
    file: source,
    find: '{ onExcessProperty: "error" }',
    replace: '{ onExcessProperty: "ignore" }',
    catcher: { test: tests, title: "refusing extra fields with Invalid" },
  },
  {
    id: "a stream handler's calls are not its children",
    file: owners,
    find: "    Effect.provideService(CallChain, link),\n",
    replace: "",
    catcher: { test: tests, title: interrupts },
  },
  {
    id: "a subscription never ends for the calls its handler made",
    file: owners,
    find: "    Effect.ensuring(Deferred.succeed(link.returned, undefined)),\n",
    replace: "",
    catcher: { test: tests, title: interrupts },
  },
  {
    id: "a subscription stops being a call before its handler's resources are released",
    file: owners,
    find: "    Effect.scoped,\n    Effect.ensuring(Deferred.succeed(link.returned, undefined)),\n",
    replace:
      "    Effect.ensuring(Deferred.succeed(link.returned, undefined)),\n    Effect.scoped,\n",
    catcher: { test: releases, title: released },
  },
  {
    id: "a call from a stream finalizer that runs when the subscription closes starts a chain of its own",
    file: owners,
    find: ownerContext,
    replace: pullContext,
    catcher: { test: releases, title: released },
  },
  {
    id: "the action.call rules see a call from a handler's release as rooted at the plugin",
    file: owners,
    find: ownerContext,
    replace: pullContext,
    catcher: { test: releases, title: ruled },
  },
  {
    id: "a subscription writes to pico.db",
    file: source,
    find: catchDefects,
    replace:
      catchDefects +
      '    Stream.onStart(call.session === undefined ? Effect.void : Effect.ignore(Effect.provideContext(Sessions.send(call.session, { id: InputId.make("01KDVDNAZT5A3CSKN9TJ5H6DKD"), text: "subscribed" }), entry.services))),\n',
    also: [
      {
        find: 'import type { ActionFailed, Call, HandlerServices, Outcome } from "@pico/plugin-api";',
        replace:
          'import { type ActionFailed, type Call, type HandlerServices, InputId, type Outcome, Sessions } from "@pico/plugin-api";',
      },
    ],
    catcher: { test: tests, title: "writes nothing to pico.db" },
  },
  {
    id: "shutdown leaves open a subscription whose consumer is not pulling",
    file: owners,
    find: runInSet,
    replace: detached,
    catcher: { test: lifetime, title: paused },
  },
  {
    id: "a subscription that arrives after shutdown starts its handler",
    file: owners,
    find: runInSet,
    replace: detached,
    catcher: { test: lifetime, title: late },
  },
  {
    id: "shutdown does not wait for a subscription's handler to stop",
    file: owners,
    find: scoped,
    replace:
      "  }).pipe(\n    (body) => Effect.flatMap(Scope.make(), (scope) => body.pipe(Scope.provide(scope), Effect.onExit((exit) => Effect.asVoid(Effect.forkDetach(Scope.close(scope, exit)))))),\n",
    catcher: { test: lifetime, title: paused },
  },
  {
    id: "a consumer's next pull after shutdown ends the subscription as if the stream were done",
    file: owners,
    find: ownerEnd,
    replace: cleanEnd,
    also: [{ find: causeType, replace: causeValue }],
    catcher: { test: lifetime, title: paused },
  },
  {
    id: "shutdown ends the subscription a consumer waits on as if the stream were done",
    file: owners,
    find: ownerEnd,
    replace: cleanEnd,
    also: [{ find: causeType, replace: causeValue }],
    catcher: { test: tests, title: shutdown },
  },
  {
    id: "shutdown leaves a consumer waiting in a pull waiting",
    file: owners,
    find: "              if (unread !== undefined) Deferred.doneUnsafe(unread, ended);\n",
    replace: "",
    catcher: { test: tests, title: shutdown },
  },
  {
    id: "a subscription pulls its handler ahead of its consumer",
    file: owners,
    find: "      const reply = yield* Queue.take(demands);\n      const pulled = yield* Effect.exit(pull);\n",
    replace:
      "      const pulled = yield* Effect.exit(pull);\n      const reply = yield* Queue.take(demands);\n",
    catcher: { test: lifetime, title: pulledOnDemand },
  },
  {
    id: "a subscription pulls its handler ahead of its consumer some scheduler turns later",
    file: owners,
    find: "        ),\n      ),\n  }),\n);",
    replace: "        ),\n      ).pipe(Stream.interruptWhen(Effect.never)),\n  }),\n);",
    catcher: { test: lifetime, title: pulledOnDemand },
  },
  {
    id: "a pull after an interrupted pull asks the handler for the next item",
    file: owners,
    find: "              if (unread === undefined) {\n",
    replace: "              if (true) {\n",
    catcher: { test: lifetime, title: repulled },
  },
  {
    id: "a pull reads again the item the pull before it read",
    file: owners,
    find: "                unread = undefined;\n",
    replace: "",
    catcher: { test: lifetime, title: pulledOnDemand },
  },
  {
    id: "a consumer that stops leaves its subscription's handler running",
    file: owners,
    find: "              Effect.tap((fiber) => Scope.addFinalizer(scope, Fiber.interrupt(fiber))),\n",
    replace: "",
    catcher: { test: tests, title: interrupts },
  },
  {
    id: "a consumer interrupted while its subscription opens leaves the subscription running",
    file: owners,
    find: "              Effect.uninterruptible,\n",
    replace: "",
    catcher: {
      test: lifetime,
      title: "stops a subscription whose consumer is interrupted while it opens",
    },
  },
  {
    id: "a client calls a stream query",
    file: "packages/core/src/invoke.ts",
    find: callable,
    replace: uncallable,
    catcher: { test: tests, title: "gets invalid from Client.call" },
  },
  {
    id: "a plugin calls a stream query",
    file: "packages/core/src/invoke.ts",
    find: callable,
    replace: uncallable,
    catcher: { test: tests, title: "gets Invalid from a plugin's Actions.call" },
  },
  {
    id: "a model and a Delegate.call call a stream query a hook offered",
    file: "packages/core/src/invoke.ts",
    find: callable,
    replace: uncallable,
    catcher: { test: tests, title: "gets invalid from a model's call and from a Delegate.call" },
  },
  {
    id: "a stream query is offered to the model",
    file: "packages/plugin-api/src/plugin.ts",
    find: 'expose: stream ? "never" : (spec.expose ?? "deferred"),',
    replace: 'expose: spec.expose ?? "deferred",',
    catcher: { test: tests, title: "is never offered to the model" },
  },
  {
    id: "a stream handler sees its caller's services",
    file: owners,
    find: ownServices,
    replace: "  ) as never;\n",
    catcher: {
      test: "packages/core/src/own-services.test.ts",
      title: "sees only its own plugin services",
    },
  },
  {
    id: "a stream handler's finalizers see the services of the fiber that closes its scope",
    file: owners,
    find: scoped,
    replace: "  }).pipe(\n    withOwnServices(services),\n    Effect.scoped,\n",
    also: [{ find: ownServices, replace: "  );\n" }],
    catcher: {
      test: "packages/core/src/own-services.test.ts",
      title: "sees only its own plugin services",
    },
  },
  {
    id: "a stream query is bound as an action that does not stream",
    file: "packages/core/src/plugin.ts",
    find: "          if (action.stream)\n",
    replace: "          if (action.name === undefined)\n",
    catcher: { test: tests, title: streams },
  },
  {
    id: "a subscription to a plain action says why before what it refuses",
    file: "packages/core/src/subscription.ts",
    find: "`${call.action} cannot be subscribed to: it is not a stream query; call it instead`",
    replace:
      "`${call.action} is not a stream query, so it cannot be subscribed to; call it instead`",
    catcher: { test: tests, title: "refuses with Invalid an action that does not stream" },
  },
  {
    id: "a call to a stream query says why before what it refuses",
    file: "packages/core/src/invoke.ts",
    find: "`${call.action} cannot be called: it is a stream query, which a client subscribes to`",
    replace:
      "`${call.action} is a stream query, which a client subscribes to; nothing can call it`",
    catcher: { test: tests, title: "gets invalid from Client.call" },
  },
];
