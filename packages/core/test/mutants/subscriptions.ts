const tests = "packages/core/src/subscription.test.ts";
const source = "packages/core/src/subscription.ts";
const client = "packages/core/src/client.ts";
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
    find: "        Cause.hasInterruptsOnly(cause) ? Effect.failCause(cause) : died(call, entry, cause),",
    replace: "        Effect.failCause(cause),",
    catcher: { test: tests, title: ends },
  },
  {
    id: "a stream handler's ActionFailed keeps its reason",
    file: source,
    find: "onSome: (error) => Effect.succeed(handlerFailure(error)),",
    replace: "onSome: (error) => Effect.fail(error),",
    catcher: { test: tests, title: "ends with Failed and the handler's message" },
  },
  {
    id: "a subscription skips the action.call rules",
    file: client,
    find: "return subscription(entry, actionCall, { call, link, input });",
    replace: "return subscription(entry, [], { call, link, input });",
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
    file: source,
    find: "    Stream.provideService(CallChain, link),\n",
    replace: "",
    catcher: { test: tests, title: interrupts },
  },
  {
    id: "a subscription never ends for the calls its handler made",
    file: source,
    find: "    Stream.ensuring(Deferred.succeed(link.returned, undefined)),\n",
    replace: "",
    catcher: { test: tests, title: interrupts },
  },
  {
    id: "a subscription writes to pico.db",
    file: source,
    find: "    Stream.ensuring(Deferred.succeed(link.returned, undefined)),\n",
    replace:
      '    Stream.ensuring(Deferred.succeed(link.returned, undefined)),\n    Stream.onStart(call.session === undefined ? Effect.void : Effect.ignore(Effect.provideContext(Sessions.send(call.session, { id: InputId.make("01KDVDNAZT5A3CSKN9TJ5H6DKD"), text: "subscribed" }), entry.services))),\n',
    also: [
      {
        find: 'import type { ActionFailed, Call, Outcome } from "@pico/plugin-api";',
        replace:
          'import { type ActionFailed, type Call, InputId, type Outcome, Sessions } from "@pico/plugin-api";',
      },
    ],
    catcher: { test: tests, title: "writes nothing to pico.db" },
  },
  {
    id: "shutdown leaves subscriptions open",
    file: client,
    find: "          ).pipe(Stream.interruptWhen(cutAtShutdown)),\n",
    replace: "          ),\n",
    catcher: { test: tests, title: shutdown },
  },
  {
    id: "shutdown ends a subscription as if the stream were done",
    file: client,
    find: "Effect.andThen(Deferred.await(shutdown), Effect.interrupt)",
    replace: "Deferred.await(shutdown)",
    catcher: { test: tests, title: shutdown },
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
    file: source,
    find: "        streamWithOwnServices(services),\n",
    replace: "        Stream.provideContext(services),\n",
    catcher: {
      test: "packages/core/src/own-services.test.ts",
      title: "sees only its own plugin services",
    },
  },
  {
    id: "a stream handler's finalizers see the services of the fiber that closes its scope",
    file: "packages/core/src/own-services.ts",
    find: "          const inner = yield* Scope.make();\n          yield* Scope.addFinalizerExit(outer, (exit) => owned(Scope.close(inner, exit)));\n          const pull = yield* owned(Channel.toTransform(stream.channel)(upstream, inner));",
    replace:
      "          const pull = yield* owned(Channel.toTransform(stream.channel)(upstream, outer));",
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
];
