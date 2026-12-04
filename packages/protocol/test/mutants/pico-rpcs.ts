const wire = "packages/protocol/src/pico-rpcs.test.ts";
const subscribe = "packages/protocol/src/subscribe.test.ts";
const rpcs = "packages/protocol/src/pico-rpcs.ts";
const handed = "hands a Call's action, input, session and timeout to the daemon's call";
const initialize = "answers Initialize with the daemon's protocol version";

export default [
  {
    id: "Initialize answers the version the client sent",
    file: "packages/protocol/src/pico-rpcs.ts",
    find: "Initialize: () => Effect.succeed({ protocolVersion }),",
    replace: "Initialize: (payload) => Effect.succeed(payload),",
    catcher: { test: wire, title: initialize },
  },
  {
    id: "the protocol version stays at 1",
    file: "packages/protocol/src/protocol-version.ts",
    find: "export const protocolVersion = 2;",
    replace: "export const protocolVersion = 1;",
    catcher: { test: wire, title: initialize },
  },
  {
    id: "a Call's session never reaches the daemon's call",
    file: "packages/protocol/src/pico-rpcs.ts",
    find: "Call: ({ action, input, ...options }) => call(action, input, options),",
    replace:
      "Call: ({ action, input, timeout }) => call(action, input, timeout === undefined ? {} : { timeout }),",
    catcher: { test: wire, title: handed },
  },
  {
    id: "a Call's timeout never reaches the daemon's call",
    file: "packages/protocol/src/pico-rpcs.ts",
    find: "Call: ({ action, input, ...options }) => call(action, input, options),",
    replace:
      "Call: ({ action, input, session }) => call(action, input, session === undefined ? {} : { session }),",
    catcher: { test: wire, title: handed },
  },
  {
    id: "a daemon's Call cannot be interrupted",
    file: "packages/protocol/src/pico-rpcs.ts",
    find: "Call: ({ action, input, ...options }) => call(action, input, options),",
    replace:
      "Call: ({ action, input, ...options }) => Effect.uninterruptible(call(action, input, options)),",
    catcher: {
      test: wire,
      title: "interrupts the daemon's call when the client interrupts its Call",
    },
  },
  {
    id: "a daemon's Call outlives the connection that sent it",
    file: "packages/protocol/src/pico-rpcs.ts",
    find: "Call: ({ action, input, ...options }) => call(action, input, options),",
    replace:
      "Call: ({ action, input, ...options }) => Effect.uninterruptible(call(action, input, options)),",
    catcher: {
      test: wire,
      title: "interrupts the daemon's call when the client's connection closes",
    },
  },
  {
    id: "a Call's timeout takes fractions of a millisecond",
    file: "packages/protocol/src/call.ts",
    find: "Schema.Int.check(Schema.isGreaterThan(0))",
    replace: "Schema.Finite.check(Schema.isGreaterThan(0))",
    catcher: { test: wire, title: "refuses a Call whose timeout is a fraction of a millisecond" },
  },
  {
    id: "a Call's timeout takes zero",
    file: "packages/protocol/src/call.ts",
    find: "Schema.Int.check(Schema.isGreaterThan(0))",
    replace: "Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))",
    catcher: { test: wire, title: "refuses a Call whose timeout is zero" },
  },
  {
    id: "a Call's Outcome keeps only its tag on the wire",
    file: "packages/protocol/src/call.ts",
    find: "  success: Outcome,\n",
    replace: '  success: Schema.Struct({ _tag: Schema.Literals(["Success", "Failure"]) }),\n',
    catcher: { test: wire, title: "brings every Outcome back unchanged" },
  },
  {
    id: "a Call drops payload keys it does not name",
    file: "packages/protocol/src/call.ts",
    find: '}).annotate(Rpc.ParseOptions, { onExcessProperty: "error" });',
    replace: "});",
    catcher: { test: wire, title: "refuses a Call whose payload has a key it does not name" },
  },
  {
    id: "an Initialize refuses payload keys it does not name",
    file: "packages/protocol/src/protocol-version.ts",
    find: 'Rpc.make("Initialize", { payload: Version, success: Version });',
    replace:
      'Rpc.make("Initialize", { payload: Version, success: Version }).annotate(Rpc.ParseOptions, { onExcessProperty: "error" });',
    catcher: {
      test: wire,
      title: "answers an Initialize whose payload has a key it does not name",
    },
  },
  {
    id: "a Subscribe's session never reaches the daemon's subscribe",
    file: rpcs,
    find: "Subscribe: ({ action, input, ...options }) => subscribe(action, input, options),",
    replace: "Subscribe: ({ action, input }) => subscribe(action, input, {}),",
    catcher: { test: subscribe, title: "streams the daemon's items in order" },
  },
  {
    id: "a Subscribe's items lose what the daemon put in them",
    file: "packages/protocol/src/subscribe.ts",
    find: "  success: Schema.Json,\n",
    replace: "  success: Schema.Struct({}),\n",
    catcher: { test: subscribe, title: "streams the daemon's items in order" },
  },
  {
    id: "a Subscribe's ActionFailed keeps only Failed on the wire",
    file: "packages/protocol/src/subscribe.ts",
    find: "  error: ActionFailed,\n",
    replace:
      '  error: Schema.Struct({ _tag: Schema.Literal("ActionFailed"), reason: Schema.Struct({ _tag: Schema.Literal("Failed"), message: Schema.String }) }),\n',
    catcher: { test: subscribe, title: "keeping each reason" },
  },
  {
    id: "a Subscribe drops payload keys it does not name",
    file: "packages/protocol/src/subscribe.ts",
    find: '}).annotate(Rpc.ParseOptions, { onExcessProperty: "error" });',
    replace: "});",
    catcher: {
      test: subscribe,
      title: "refuses a Subscribe whose payload has a key it does not name",
    },
  },
  {
    id: "the daemon ends an interrupted Subscribe as if the stream were done",
    file: rpcs,
    find: "Subscribe: ({ action, input, ...options }) => subscribe(action, input, options),",
    replace:
      "Subscribe: ({ action, input, ...options }) => subscribe(action, input, options).pipe(Stream.catchCause((cause) => Cause.hasInterruptsOnly(cause) ? Stream.empty : Stream.failCause(cause))),",
    also: [
      {
        find: 'import type * as Stream from "effect/Stream";',
        replace: 'import * as Cause from "effect/Cause";\nimport * as Stream from "effect/Stream";',
      },
    ],
    catcher: { test: subscribe, title: "ends with an interrupt, not a clean end" },
  },
  {
    id: "a daemon's Subscribe outlives the client's interrupt",
    file: rpcs,
    find: "Subscribe: ({ action, input, ...options }) => subscribe(action, input, options),",
    replace:
      "Subscribe: ({ action, input, ...options }) => Stream.fromEffect(Effect.forkDetach(Stream.runDrain(subscribe(action, input, options)))).pipe(Stream.drain, Stream.concat(Stream.never)),",
    also: [
      {
        find: 'import type * as Stream from "effect/Stream";',
        replace: 'import * as Stream from "effect/Stream";',
      },
    ],
    catcher: { test: subscribe, title: "stops the daemon's stream when the client interrupts" },
  },
  {
    id: "a daemon's Subscribe outlives the connection that sent it",
    file: rpcs,
    find: "Subscribe: ({ action, input, ...options }) => subscribe(action, input, options),",
    replace:
      "Subscribe: ({ action, input, ...options }) => Stream.fromEffect(Effect.forkDetach(Stream.runDrain(subscribe(action, input, options)))).pipe(Stream.drain, Stream.concat(Stream.never)),",
    also: [
      {
        find: 'import type * as Stream from "effect/Stream";',
        replace: 'import * as Stream from "effect/Stream";',
      },
    ],
    catcher: {
      test: subscribe,
      title: "stops the daemon's stream when the client's connection closes",
    },
  },
  {
    id: "the daemon pulls a Subscribe ahead of the client's acks",
    file: rpcs,
    find: "Subscribe: ({ action, input, ...options }) => subscribe(action, input, options),",
    replace:
      "Subscribe: ({ action, input, ...options }) => subscribe(action, input, options).pipe(Stream.buffer({ capacity: 16 })),",
    also: [
      {
        find: 'import type * as Stream from "effect/Stream";',
        replace: 'import * as Stream from "effect/Stream";',
      },
    ],
    catcher: { test: subscribe, title: "pulls the daemon's next item only after the client acks" },
  },
];
