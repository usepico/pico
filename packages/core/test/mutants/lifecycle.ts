const lifecycle = "packages/core/src/lifecycle.ts";
const tests = "packages/core/src/lifecycle.test.ts";
const fails = "logs a warning naming the plugin when its work fails or dies";

export default [
  {
    id: "an afterStartup work runs during its setup",
    file: lifecycle,
    find: "              if (started) return run(owner, work);\n",
    replace: "              return run(owner, work);\n",
    catcher: { test: tests, title: "runs its work after every setup returned" },
  },
  {
    id: "the load never starts the works it holds",
    file: "packages/core/src/load.ts",
    find: "    yield* works.start;\n",
    replace: "",
    catcher: { test: tests, title: "runs its work after every setup returned" },
  },
  {
    id: "an afterStartup work runs without its plugin's handler services",
    file: lifecycle,
    find: "        withOwnServices(owner.services),\n",
    replace: "",
    catcher: { test: tests, title: "gives its work the plugin's handler services" },
  },
  {
    id: "a work's typed failure escapes",
    file: lifecycle,
    find: "(cause) => !Cause.hasInterruptsOnly(cause),",
    replace: "(cause) => Cause.hasDies(cause),",
    catcher: { test: tests, title: fails },
  },
  {
    id: "a work that interrupts itself is logged as failed",
    file: lifecycle,
    find: "(cause) => !Cause.hasInterruptsOnly(cause),",
    replace: "() => true,",
    catcher: { test: tests, title: fails },
  },
  {
    id: "a failed work is logged below Warn",
    file: lifecycle,
    find: "Effect.logWarning(`an afterStartup work of ${owner.id} failed`, cause)",
    replace: "Effect.logDebug(`an afterStartup work of ${owner.id} failed`, cause)",
    catcher: { test: tests, title: fails },
  },
  {
    id: "a failed work's warning names no plugin",
    file: lifecycle,
    find: "            Effect.annotateLogs({ plugin: owner.id }),\n",
    replace: "",
    catcher: { test: tests, title: fails },
  },
  {
    id: "an Off plugin's scope stays open for its works",
    file: "packages/core/src/load.ts",
    find: "        closed(scope, exit).pipe(\n",
    replace: "        Effect.void.pipe(\n",
    catcher: { test: tests, title: "never runs the work of a plugin that ends Off" },
  },
  {
    id: "a Lifecycle used after startup drops its work",
    file: lifecycle,
    find: "              if (started) return run(owner, work);\n",
    replace: "              if (started) return Effect.void;\n",
    catcher: { test: tests, title: "runs at once a work recorded after startup" },
  },
  {
    id: "a work outlives its plugin's scope",
    file: lifecycle,
    find: "    Effect.forkIn(\n",
    replace: "    ((self: Effect.Effect<void>, _scope: unknown) => Effect.forkDetach(self))(\n",
    catcher: { test: tests, title: "interrupts its work when the layer closes" },
  },
  {
    id: "an afterStartup work started in a handler runs as that call's child",
    file: lifecycle,
    find: "        Effect.provideService(CallChain, undefined),\n",
    replace: "",
    catcher: { test: tests, title: "starts a work recorded inside a handler as a call of its own" },
  },
];
