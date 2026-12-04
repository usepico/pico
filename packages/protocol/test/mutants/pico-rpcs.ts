const wire = "packages/protocol/src/pico-rpcs.test.ts";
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
    id: "the protocol version starts at 0",
    file: "packages/protocol/src/protocol-version.ts",
    find: "export const protocolVersion = 1;",
    replace: "export const protocolVersion = 0;",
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
];
