const daemon = "apps/daemon/src/daemon.test.ts";
const shutdown = "apps/daemon/src/shutdown.test.ts";
const liveness = "apps/daemon/src/liveness.test.ts";
const exits = "apps/daemon/src/exit-code.test.ts";
const homes = "apps/daemon/src/home-dir.test.ts";
const boots = "boots a home, prints a line as each boot step starts and one ready line";
const watched = "pushes the plugins_list output through plugins_watch";
const locked = "refuses to start on a home another daemon holds";
const setupFirst = "opens no listener until every plugin's setup has returned";
const sigterm = "stops reading requests and closes every connection";
const dying = "exits 1 and prints the cause when a plugin dies while the host closes";
const frozen = "drops a frozen client within the idle timeout";
const limited = "answers a request of up to 16 MiB, 16,777,216 bytes";
const configExit = "is 78 when the user's files must change";
const clashBoots = "is not reached when a plugin directory has the id or the name of a builtin";
const otherExit = "is 1 for every other failure";

const escapes = "keeps each boot step on one line";
export default [
  {
    id: "main.ts starts no daemon",
    file: "apps/daemon/src/main.ts",
    find: "runDaemon({ idleSeconds: 120, maxRequestBytes });",
    replace: "void runDaemon;",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "the daemon listens while the host boots and holds each request until it has booted",
    file: "apps/daemon/src/daemon.ts",
    find: "    const host = yield* Layer.build(Host.layer({ home, builtins, onBootStep, ...stepLimits }));\n",
    replace:
      "    const booting = yield* Effect.forkScoped(Layer.build(Host.layer({ home, builtins, onBootStep, ...stepLimits })));\n    const booted = Effect.map(Fiber.join(booting), (host) => Context.get(host, Host.Client));\n",
    also: [
      {
        find: "    const client = Context.get(host, Host.Client);\n",
        replace:
          '    const client = {\n      call: (...args) => Effect.flatMap(booted, (booted) => booted.call(...args)),\n      subscribe: (...args) => Stream.unwrap(Effect.map(booted, (booted) => booted.subscribe(...args))),\n    } as Host.Client["Service"];\n',
      },
      {
        find: 'import * as Effect from "effect/Effect";',
        replace:
          'import * as Effect from "effect/Effect";\nimport * as Fiber from "effect/Fiber";\nimport * as Stream from "effect/Stream";',
      },
    ],
    catcher: { test: daemon, title: setupFirst },
  },
  {
    id: "the host closes before the listener stops",
    file: "apps/daemon/src/daemon.ts",
    find: "    const host = yield* Layer.build(Host.layer({ home, builtins, onBootStep, ...stepLimits }));\n",
    replace:
      "    const hostScope = yield* Scope.make();\n    const host = yield* Layer.build(Host.layer({ home, builtins, onBootStep, ...stepLimits })).pipe(Scope.provide(hostScope));\n",
    also: [
      {
        find: "    yield* writeDaemonFile(",
        replace:
          "    yield* Effect.addFinalizer((exit) => Scope.close(hostScope, exit));\n    yield* writeDaemonFile(",
      },
      {
        find: 'import * as Logger from "effect/Logger";',
        replace: 'import * as Logger from "effect/Logger";\nimport * as Scope from "effect/Scope";',
      },
    ],
    catcher: { test: shutdown, title: sigterm },
  },
  {
    id: "daemon.json goes before the listener stops",
    file: "apps/daemon/src/daemon.ts",
    find: "    yield* Effect.addFinalizer(() => removeDaemonFile(home, token));\n",
    replace: "",
    also: [
      {
        find: "    yield* writeDaemonFile(",
        replace:
          "    yield* Effect.addFinalizer(() => removeDaemonFile(home, token));\n    yield* writeDaemonFile(",
      },
    ],
    catcher: { test: shutdown, title: sigterm },
  },
  {
    id: "daemon.json stays after a clean shutdown",
    file: "apps/daemon/src/daemon.ts",
    find: "    yield* Effect.addFinalizer(() => removeDaemonFile(home, token));\n",
    replace: "",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "daemon.json names another process",
    file: "apps/daemon/src/daemon.ts",
    find: "pid: process.pid,",
    replace: "pid: process.ppid,",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "the ready line carries the token",
    file: "apps/daemon/src/daemon.ts",
    find: "`pico-daemon ready ${daemonUrl(port)}`",
    replace: "`pico-daemon ready ${daemonUrl(port)}?token=${token}`",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "the ready line comes out on stderr",
    file: "apps/daemon/src/daemon.ts",
    find: "yield* Console.log(`pico-daemon ready",
    replace: "yield* Console.error(`pico-daemon ready",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "logs go to stdout beside the ready line",
    file: "apps/daemon/src/daemon.ts",
    find: "      Effect.provideService(Logger.LogToStderr, true),\n",
    replace: "",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "a SIGTERM shutdown exits 130",
    file: "apps/daemon/src/exit-code.ts",
    find: "Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause) ? 0 : exitCodeOf(exit.cause)",
    replace:
      "Exit.isSuccess(exit) ? 0 : Cause.hasInterruptsOnly(exit.cause) ? 130 : exitCodeOf(exit.cause)",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "a plugin that dies while the host closes leaves a clean exit",
    file: "apps/daemon/src/exit-code.ts",
    find: "Exit.isSuccess(exit) || Cause.hasInterruptsOnly(exit.cause) ? 0 : exitCodeOf(exit.cause)",
    replace: "Exit.isSuccess(exit) || Cause.hasInterrupts(exit.cause) ? 0 : exitCodeOf(exit.cause)",
    catcher: { test: shutdown, title: dying },
  },
  {
    id: "a failure while the daemon shuts down goes unreported, because the interrupted fiber skips the report",
    file: "apps/daemon/src/daemon.ts",
    find: "      Effect.onError(reported),\n",
    replace: "      Effect.tapCause(reported),\n",
    catcher: { test: shutdown, title: dying },
  },
  {
    id: "a clean SIGTERM prints its interrupt",
    file: "apps/daemon/src/exit-code.ts",
    find: "  if (Cause.hasInterruptsOnly(cause)) return Effect.void;\n",
    replace: "",
    catcher: { test: shutdown, title: sigterm },
  },
  {
    id: "a config error exits 1",
    file: "apps/daemon/src/exit-code.ts",
    find: "const configExit = 78;",
    replace: "const configExit = 1;",
    catcher: { test: exits, title: configExit },
  },
  {
    id: "every boot failure exits 78",
    file: "apps/daemon/src/exit-code.ts",
    find: "failure instanceof Host.BadConfig ? configExit : 1;",
    replace: "failure instanceof Host.BadConfig ? configExit : configExit;",
    catcher: { test: exits, title: otherExit },
  },
  {
    id: "a plugin directory that clashes with a builtin stops the boot",
    file: "packages/host/src/plugin-conflict.ts",
    find: "if (undecided !== undefined) {",
    replace: "if (groups.some(([, group]) => group.length > 1)) {",
    catcher: { test: exits, title: clashBoots },
  },
  {
    id: "a boot failure prints a stack instead of its message",
    file: "apps/daemon/src/exit-code.ts",
    find: "failure instanceof Error && !Cause.hasDies(cause) ? failure.message : Cause.pretty(cause)",
    replace: "Cause.pretty(cause)",
    catcher: { test: exits, title: otherExit },
  },
  {
    id: "the daemon ignores --home",
    file: "apps/daemon/src/home-dir.ts",
    find: "resolveHome(yield* homeArgument(yield* (yield* Stdio.Stdio).args))",
    replace: "resolveHome(yield* homeArgument([]))",
    catcher: { test: homes, title: "is --home, else PICO_HOME, else ~/.pico-next" },
  },
  {
    id: "the daemon takes arguments it does not know",
    file: "apps/daemon/src/home-dir.ts",
    find: 'flag === "--home" && home !== undefined && rest.length === 0',
    replace: "true",
    catcher: { test: exits, title: otherExit },
  },
  {
    id: "the home lock is never taken",
    file: "apps/daemon/src/home-lock.ts",
    find: '        database.run("BEGIN EXCLUSIVE");\n        database.run("COMMIT");\n',
    replace: "",
    catcher: { test: daemon, title: locked },
  },
  {
    id: "the daemon drops its lock handle, so garbage collection frees the lock",
    file: "apps/daemon/src/home-lock.ts",
    find: "        return database;\n",
    replace: "        return undefined;\n",
    catcher: { test: daemon, title: locked },
  },
  {
    id: "a held home does not name the daemon that holds it",
    file: "apps/daemon/src/home-lock.ts",
    find: "`another daemon holds ${home}; the last daemon.json there names pid ${pid}`",
    replace: "`another daemon holds ${home}`",
    catcher: { test: daemon, title: locked },
  },
  {
    id: "a held home fails like any other lock error",
    file: "apps/daemon/src/home-lock.ts",
    find: "          ({ busy }) => busy,",
    replace: "          () => false,",
    catcher: { test: daemon, title: locked },
  },
  {
    id: "the listener binds every address",
    file: "apps/daemon/src/listener.ts",
    find: '      hostname: "127.0.0.1",',
    replace: '      hostname: "0.0.0.0",',
    catcher: { test: daemon, title: boots },
  },
  {
    id: "the listener takes a fixed port",
    file: "apps/daemon/src/listener.ts",
    find: "      port: 0,",
    replace: "      port: 47823,",
    catcher: { test: daemon, title: locked },
  },
  {
    id: "the idle timeout is Bun's default of 120 seconds",
    file: "apps/daemon/src/listener.ts",
    find: "        idleTimeout: options.idleSeconds,\n",
    replace: "",
    catcher: { test: liveness, title: frozen },
  },
  {
    id: "the daemon never pings a quiet client",
    file: "apps/daemon/src/listener.ts",
    find: "        sendPings: true,\n",
    replace: "        sendPings: false,\n",
    catcher: { test: liveness, title: frozen },
  },
  {
    id: "shutdown keeps reading open connections until their clients close them",
    file: "apps/daemon/src/listener.ts",
    find: "      disablePreemptiveShutdown: true,\n",
    replace: "",
    catcher: { test: shutdown, title: sigterm },
  },
  {
    id: "the rpc route cannot be interrupted, so shutdown cannot end its connections",
    file: "apps/daemon/src/rpc-route.ts",
    find: "  }).pipe(Effect.interruptible);",
    replace: "  });",
    catcher: { test: shutdown, title: sigterm },
  },
  {
    id: "every path serves rpc",
    file: "apps/daemon/src/rpc-route.ts",
    find: '    if (url.pathname !== "/rpc") return HttpServerResponse.empty({ status: 404 });\n',
    replace: "",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "a request without a token reaches the rpc route",
    file: "apps/daemon/src/token.ts",
    find: "given !== null && Mac.timingSafeEqual",
    replace: "given === null || Mac.timingSafeEqual",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "any token opens the rpc route",
    file: "apps/daemon/src/token.ts",
    find: "given !== null && Mac.timingSafeEqual(encoder.encode(token), encoder.encode(given))",
    replace: "given !== null",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "every start gets the same token",
    file: "apps/daemon/src/token.ts",
    find: "  Base64Url.encode,\n);",
    replace: '  () => "a".repeat(43),\n);',
    catcher: { test: daemon, title: locked },
  },
  {
    id: "the token has 64 bits",
    file: "apps/daemon/src/token.ts",
    find: "const tokenBytes = 32;",
    replace: "const tokenBytes = 8;",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "daemon.json is readable by every user",
    file: "apps/daemon/src/daemon-file.ts",
    find: '{ flag: "wx", mode: 0o600 }',
    replace: '{ flag: "wx", mode: 0o644 }',
    catcher: { test: daemon, title: boots },
  },
  {
    id: "daemon.json is written in place, through a link at its path",
    file: "apps/daemon/src/daemon-file.ts",
    find: '    yield* fs.writeFileString(temp, yield* encoded(contents), { flag: "wx", mode: 0o600 });\n    yield* fs.rename(temp, file).pipe(Effect.onError(() => Effect.ignore(fs.remove(temp))));\n',
    replace: "    yield* fs.writeFileString(file, yield* encoded(contents), { mode: 0o600 });\n",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "the daemon removes a daemon.json another daemon wrote",
    file: "apps/daemon/src/daemon-file.ts",
    find: "    if (written.token !== token) return;\n",
    replace: "",
    catcher: { test: daemon, title: watched },
  },
  {
    id: "the daemon takes messages up to Bun's default size",
    file: "apps/daemon/src/listener.ts",
    find: "        maxPayloadLength: options.maxRequestBytes,\n",
    replace: "",
    catcher: { test: daemon, title: limited },
  },
  {
    id: "the daemon takes a request limit other than the protocol's",
    file: "apps/daemon/src/main.ts",
    find: "runDaemon({ idleSeconds: 120, maxRequestBytes });",
    replace: "runDaemon({ idleSeconds: 120, maxRequestBytes: maxRequestBytes + 1 });",
    catcher: { test: daemon, title: limited },
  },
  {
    id: "the daemon listens with the protocol's limit, whatever it is started with",
    file: "apps/daemon/src/daemon.ts",
    find: "listen({ client, token, idleSeconds, maxRequestBytes })",
    replace: "listen({ client, token, idleSeconds, maxRequestBytes: 16 * 1024 * 1024 })",
    catcher: { test: daemon, title: limited },
  },
  {
    id: "the boot steps go to stderr",
    file: "apps/daemon/src/daemon.ts",
    find: "const onBootStep = (step: Host.BootStep) => Console.log(bootStepLine(step));",
    replace: "const onBootStep = (step: Host.BootStep) => Console.error(bootStepLine(step));",
    catcher: { test: daemon, title: boots },
  },
  {
    id: "a setup's boot step names no plugin",
    file: "apps/daemon/src/boot-step-line.ts",
    find: "return `setting up ${step.plugin}`;",
    replace: 'return "setting up a plugin";',
    catcher: { test: daemon, title: boots },
  },
  {
    id: "an import's boot step names no directory",
    file: "apps/daemon/src/boot-step-line.ts",
    find: "return `importing plugin directory ${step.dir}`;",
    replace: 'return "importing a plugin directory";',
    catcher: { test: daemon, title: boots },
  },
  {
    id: "a boot step keeps the control characters of a directory's name",
    file: "apps/daemon/src/boot-step-line.ts",
    find: "`pico-daemon booting ${escaped(stepText(step))}`",
    replace: "`pico-daemon booting ${stepText(step)}`",
    catcher: { test: daemon, title: escapes },
  },
  {
    id: "a boot step escapes only a newline",
    file: "apps/daemon/src/boot-step-line.ts",
    find: '/[\\\\"\\p{Cc}]/gu',
    replace: "/\\n/gu",
    catcher: { test: daemon, title: escapes },
  },
  {
    id: "a stop's boot step reads as a setup",
    file: "apps/daemon/src/boot-step-line.ts",
    find: "return `stopping ${step.plugin}`;",
    replace: "return `setting up ${step.plugin}`;",
    catcher: {
      test: "apps/cli/src/daemon-status.test.ts",
      title: "names the stop step in the start timeout's reason",
    },
  },
];
