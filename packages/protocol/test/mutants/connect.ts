const connectTest = "packages/protocol/src/connect.test.ts";
const fileTest = "packages/protocol/src/daemon-file.test.ts";
const opens = "opens /rpc with the token as a query parameter";
const mismatch = "fails with ProtocolMismatch naming both versions";
const reads = "reads the pid, port, token and protocol version";
const damaged = "fails with NotRunning for a damaged daemon.json";
const unreadable = "fails with NotRunning naming the file and the error code";
const refused =
  "fails with NotRunning, TokenRefused, when the process on the port refuses the token";
const free = "fails with NotRunning, NothingListens, when nothing listens on the port";
const answered = "fails with NotRunning naming the status when the process on the port answers";
const causes = "apps/cli/src/not-running.test.ts";
const said = "exits 69 and says why when there is no daemon.json";
const frozen = "exits 69 within 15 s saying the daemon may be frozen";
const redirected = "fails with NotRunning naming the 3xx status, and follows no redirect";
const unanswered =
  "fails with NotRunning, NoAnswer, when the process on the port refuses the websocket";
const released = "reads only the status of the plain request's answer and closes the request";
const closed =
  "fails with NotRunning naming only the close code, not the reason the other side gave";
const silent =
  "fails with NotRunning, NoAnswer, when the websocket opens and the other side sends nothing";
const proxied = "goes straight to daemon.json's port, never through the proxy";
const failed = "fails with NotRunning naming only the kind of error, not the websocket's own text";

export default [
  {
    id: "connect presents no token",
    file: "packages/protocol/src/connect.ts",
    find: "?token=${encodeURIComponent(daemon.token)}",
    replace: "",
    catcher: { test: connectTest, title: opens },
  },
  {
    id: "connect accepts a daemon of any protocol version",
    file: "packages/protocol/src/connect.ts",
    find: "if (answer.protocolVersion !== protocolVersion)",
    replace: "if (false)",
    catcher: { test: connectTest, title: mismatch },
  },
  {
    id: "ProtocolMismatch names only the daemon's version",
    file: "packages/protocol/src/protocol-mismatch.ts",
    find: ", and this client speaks version ${this.client}",
    replace: "",
    catcher: { test: connectTest, title: mismatch },
  },
  {
    id: "a refused connection leaves connect waiting for a reconnect",
    file: "packages/protocol/src/connect.ts",
    find: "      .pipe(\n        Effect.catch((error) =>",
    replace:
      "      .pipe(\n        Effect.retry({ while: () => true }),\n        Effect.catch((error) =>",
    catcher: { test: connectTest, title: refused },
  },
  {
    id: "connect calls a daemon answer it cannot decode not running",
    file: "packages/protocol/src/connect.ts",
    find: '    case "RpcClientDefect":\n      return Effect.die(error);\n',
    replace: "",
    catcher: {
      test: "apps/cli/src/not-running.test.ts",
      title:
        "exits 70, not 69 with not running, when the daemon's answer to Initialize does not decode",
    },
  },
  {
    id: "daemon.json is read from the home's root",
    file: "packages/protocol/src/daemon-file.ts",
    find: 'path.join(path.resolve(home), "state", "daemon.json")',
    replace: 'path.join(path.resolve(home), "daemon.json")',
    catcher: { test: fileTest, title: reads },
  },
  {
    id: "a missing daemon.json fails as a file error",
    file: "packages/protocol/src/daemon-file.ts",
    find: 'error.reason._tag === "NotFound"',
    replace: "false",
    catcher: { test: fileTest, title: reads },
  },
  {
    id: "daemon.json drops its token",
    file: "packages/protocol/src/daemon-file.ts",
    find: "  token: Token,\n",
    replace: "",
    catcher: { test: fileTest, title: reads },
  },
  {
    id: "NotRunning goes by another tag",
    file: "packages/protocol/src/not-running.ts",
    find: '  "NotRunning",\n',
    replace: '  "Unreachable",\n',
    catcher: { test: fileTest, title: reads },
  },
  {
    id: "connect waits for a frozen daemon's close frame",
    file: "packages/protocol/src/connect.ts",
    find: "(socket) => Effect.sync(() => socket.terminate()),",
    replace: "(socket) => Effect.sync(() => socket.close(1000)),",
    catcher: {
      test: "apps/cli/src/daemon-loss.test.ts",
      title:
        "exits 0 as soon as its output is printed, also when the daemon froze after it answered",
    },
  },
  {
    id: "connect reconnects after the daemon drops the connection",
    file: "packages/protocol/src/connect.ts",
    find: "        retryPolicy: Schedule.recurs(0),\n",
    replace: "",
    catcher: {
      test: "apps/cli/src/daemon-loss.test.ts",
      title: "opens one connection and never another",
    },
  },
  {
    id: "connect waits for the daemon to answer its close frame",
    file: "packages/protocol/src/connect.ts",
    find: "(socket) => Effect.sync(() => socket.terminate()),",
    replace:
      '(socket) => Effect.callback<void>((resume) => { socket.addEventListener("close", () => resume(Effect.void)); socket.close(1000); }),',
    catcher: {
      test: "apps/cli/src/subscribe.test.ts",
      title: "on Ctrl-C exits 130 within 2 s also when the daemon is frozen",
    },
  },
  {
    id: "every websocket that does not open reads as a frozen daemon",
    file: "packages/protocol/src/connect.ts",
    find: 'error.reason.kind === "Timeout" ? Effect.succeed(noAnswer(daemon)) : unopened(daemon)',
    replace: "Effect.succeed(noAnswer(daemon))",
    catcher: { test: connectTest, title: refused },
  },
  {
    id: "a websocket that times out opening is probed too",
    file: "packages/protocol/src/connect.ts",
    find: 'error.reason.kind === "Timeout" ? Effect.succeed(noAnswer(daemon)) : unopened(daemon)',
    replace: "unopened(daemon)",
    catcher: { test: causes, title: frozen },
  },
  {
    id: "the probe leaves out the token",
    file: "packages/protocol/src/connect.ts",
    find: "`http://127.0.0.1:${daemon.port}/rpc${tokenQuery(daemon)}`",
    replace: "`http://127.0.0.1:${daemon.port}/rpc`",
    catcher: { test: connectTest, title: refused },
  },
  {
    id: "connect probes the port also when the websocket opens",
    file: "packages/protocol/src/connect.ts",
    find: "    const client = yield* Effect.provideContext(RpcClient.make(PicoRpcs), protocol);\n",
    replace:
      "    const client = yield* Effect.provideContext(RpcClient.make(PicoRpcs), protocol);\n    yield* unopened(daemon);\n",
    catcher: { test: connectTest, title: opens },
  },
  {
    id: "a free port reads as another failure",
    file: "packages/protocol/src/connect.ts",
    find: "isRefused(error.reason.cause)",
    replace: "false",
    catcher: { test: connectTest, title: free },
  },
  {
    id: "any answer to the probe reads as a refused token",
    file: "packages/protocol/src/connect.ts",
    find: "status === 401",
    replace: "status >= 400",
    catcher: { test: connectTest, title: answered },
  },
  {
    id: "the probe's other status goes unnamed",
    file: "packages/protocol/src/connect.ts",
    find: "a plain HTTP request got status ${status}",
    replace: "a plain HTTP request got an answer",
    catcher: { test: connectTest, title: answered },
  },
  {
    id: "connect waits for a frozen daemon past 10 s",
    file: "packages/protocol/src/connect.ts",
    find: "const answerWithin = Duration.seconds(10);",
    replace: "const answerWithin = Duration.seconds(20);",
    catcher: { test: causes, title: frozen },
  },
  {
    id: "a frozen daemon's message leaves out its pid",
    file: "packages/protocol/src/connect.ts",
    find: "  ...(daemon.pid === undefined ? {} : { pid: daemon.pid }),\n",
    replace: "",
    catcher: { test: causes, title: frozen },
  },
  {
    id: "a missing daemon.json is said like a free port",
    file: "packages/protocol/src/not-running.ts",
    find: "      return `the daemon is not running: ${reason.file} does not exist`;",
    replace:
      "      return `the daemon is not running: nothing listens on port ${reason.file} (its daemon.json is left from a daemon that died)`;",
    catcher: { test: causes, title: said },
  },
  {
    id: "a free port is said like a refused token",
    file: "packages/protocol/src/not-running.ts",
    find: "      return `the daemon is not running: nothing listens on port ${reason.port} (its daemon.json is left from a daemon that died)`;",
    replace:
      "      return `the daemon is not running: the process on port ${reason.port} refused this home's token (another process now holds the port)`;",
    catcher: { test: causes, title: said },
  },
  {
    id: "a refused token is said like a free port",
    file: "packages/protocol/src/not-running.ts",
    find: "      return `the daemon is not running: the process on port ${reason.port} refused this home's token (another process now holds the port)`;",
    replace:
      "      return `the daemon is not running: nothing listens on port ${reason.port} (its daemon.json is left from a daemon that died)`;",
    catcher: { test: causes, title: said },
  },
  {
    id: "a frozen daemon is said to be not running",
    file: "packages/protocol/src/not-running.ts",
    find: "did not answer within ${Duration.format(reason.after)}: port ${reason.port} took the connection but sent nothing; it may be frozen",
    replace:
      "is not running: port ${reason.port} took the connection but sent nothing within ${Duration.format(reason.after)}",
    catcher: { test: causes, title: frozen },
  },
  {
    id: "another failure leaves out what was seen",
    file: "packages/protocol/src/not-running.ts",
    find: "      return `cannot reach the daemon on port ${reason.port}: ${reason.detail}`;",
    replace: "      return `cannot reach the daemon on port ${reason.port}`;",
    catcher: { test: connectTest, title: answered },
  },
  {
    id: "a missing daemon.json names no file",
    file: "packages/protocol/src/daemon-file.ts",
    find: '{ reason: { _tag: "NoDaemonFile", file } }',
    replace: '{ reason: { _tag: "NoDaemonFile", file: "daemon.json" } }',
    catcher: { test: fileTest, title: reads },
  },
  {
    id: "the probe follows a redirect",
    file: "packages/protocol/src/connect.ts",
    find: '{ redirect: "manual", proxy: false }',
    replace: "{ proxy: false }",
    catcher: { test: connectTest, title: redirected },
  },
  {
    id: "the probe waits for an answer without end",
    file: "packages/protocol/src/connect.ts",
    find: "    Effect.timeoutOrElse({\n      duration: answerWithin,\n      orElse: () => Effect.succeed(noAnswer(daemon)),\n    }),\n    Effect.provideService(",
    replace: "    Effect.provideService(",
    catcher: { test: connectTest, title: unanswered },
  },
  {
    id: "a websocket closed before Initialize is answered names the reason the other side gave",
    file: "packages/protocol/src/connect.ts",
    find: "`the connection closed with code ${error.reason.code} before the daemon answered`",
    replace: "error.message",
    catcher: { test: connectTest, title: closed },
  },
  {
    id: "a websocket closed after it opened is probed",
    file: "packages/protocol/src/connect.ts",
    find: '    case "SocketCloseError":\n',
    replace:
      '    case "SocketCloseError":\n      return Effect.flatMap(unopened(daemon), (reason) => Effect.fail(new NotRunning({ reason })));\n',
    catcher: { test: connectTest, title: closed },
  },
  {
    id: "the probe leaves the connection of its answer open",
    file: "packages/protocol/src/connect.ts",
    find: "HttpClient.withScope(client).get(",
    replace: "client.get(",
    catcher: { test: connectTest, title: released },
  },
  {
    id: "the probe goes through the proxy the environment names",
    file: "packages/protocol/src/connect.ts",
    find: '{ redirect: "manual", proxy: false }',
    replace: '{ redirect: "manual" }',
    catcher: { test: causes, title: proxied },
  },
  {
    id: "a websocket that opens and then stays silent reads as another failure",
    file: "packages/protocol/src/connect.ts",
    find: "  if (pingTimedOut) return Effect.fail(new NotRunning({ reason: noAnswer(daemon) }));\n",
    replace: "",
    catcher: { test: connectTest, title: silent },
  },
  {
    id: "a websocket that fails before Initialize is answered names the error's message",
    file: "packages/protocol/src/connect.ts",
    find: "`the connection failed with ${error.reason._tag} before the daemon answered`",
    replace: "error.message",
    catcher: { test: connectTest, title: failed },
  },
  {
    id: "a websocket that fails before Initialize is answered names the websocket's own text, which holds the token",
    file: "packages/protocol/src/connect.ts",
    find: "`the connection failed with ${error.reason._tag} before the daemon answered`",
    replace:
      "String((error.reason as { readonly cause?: { readonly message?: unknown } }).cause?.message)",
    catcher: { test: connectTest, title: failed },
  },
  {
    id: "a websocket that fails after it opened is probed",
    file: "packages/protocol/src/connect.ts",
    find: "    default:\n",
    replace:
      "    default:\n      return Effect.flatMap(unopened(daemon), (reason) => Effect.fail(new NotRunning({ reason })));\n",
    catcher: { test: connectTest, title: failed },
  },
  {
    id: "daemon.json takes any integer port",
    file: "packages/protocol/src/daemon-file.ts",
    find: "  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),",
    replace: "  port: Schema.Int,",
    catcher: { test: fileTest, title: damaged },
  },
  {
    id: "daemon.json takes a pid of 0 or less",
    file: "packages/protocol/src/daemon-file.ts",
    find: "  pid: Schema.Int.check(Schema.isGreaterThan(0)),",
    replace: "  pid: Schema.Int,",
    catcher: { test: fileTest, title: damaged },
  },
  {
    id: "daemon.json takes a protocol version of 0 or less",
    file: "packages/protocol/src/daemon-file.ts",
    find: "  protocolVersion: Schema.Int.check(Schema.isGreaterThan(0)),",
    replace: "  protocolVersion: Schema.Int,",
    catcher: { test: fileTest, title: damaged },
  },
  {
    id: "daemon.json takes a token of any length",
    file: "packages/protocol/src/daemon-file.ts",
    find: "/^[\\w-]{43}$/u",
    replace: "/^[\\w-]+$/u",
    catcher: { test: fileTest, title: damaged },
  },
  {
    id: "daemon.json takes a token in standard base64",
    file: "packages/protocol/src/daemon-file.ts",
    find: "/^[\\w-]{43}$/u",
    replace: "/^[\\w+/=-]{43}$/u",
    catcher: { test: fileTest, title: damaged },
  },
  {
    id: "an empty daemon.json reads as not JSON",
    file: "packages/protocol/src/daemon-file.ts",
    find: '    if (text.trim() === "") return yield* damaged("it is empty");\n',
    replace: "",
    catcher: { test: fileTest, title: damaged },
  },
  {
    id: "a daemon.json that is not UTF-8 reads with its bad bytes replaced",
    file: "packages/protocol/src/daemon-file.ts",
    find: 'new TextDecoder("utf-8", { fatal: true })',
    replace: 'new TextDecoder("utf-8")',
    catcher: { test: fileTest, title: damaged },
  },
  {
    id: "a daemon.json that cannot be read reads as missing",
    file: "packages/protocol/src/daemon-file.ts",
    find: 'error.reason._tag === "NotFound"',
    replace: "true",
    catcher: { test: fileTest, title: unreadable },
  },
  {
    id: "a daemon.json that cannot be read reads as damaged",
    file: "packages/protocol/src/daemon-file.ts",
    find: `          : new NotRunning({
              reason: {
                _tag: "UnreadableDaemonFile",
                file,
                code: isSystemError(error.reason.cause)
                  ? error.reason.cause.code
                  : error.reason._tag,
              },
            }),`,
    replace: "          : damaged(`reading it failed with ${error.reason._tag}`),",
    catcher: { test: fileTest, title: unreadable },
  },
  {
    id: "a daemon.json that cannot be read names effect's error kind, not the system's",
    file: "packages/protocol/src/daemon-file.ts",
    find: "isSystemError(error.reason.cause)\n                  ? error.reason.cause.code\n                  : error.reason._tag",
    replace: "error.reason._tag",
    catcher: { test: fileTest, title: unreadable },
  },
  {
    id: "an unreadable daemon.json's message leaves out the error code",
    file: "packages/protocol/src/not-running.ts",
    find: "`cannot reach the daemon: reading ${reason.file} failed with ${reason.code}`",
    replace: "`cannot reach the daemon: reading ${reason.file} failed`",
    catcher: { test: fileTest, title: unreadable },
  },
  {
    id: "a damaged daemon.json's message leaves out the file",
    file: "packages/protocol/src/not-running.ts",
    find: "`cannot reach the daemon: ${reason.file} is damaged (${reason.problem})`",
    replace: "`cannot reach the daemon: daemon.json is damaged (${reason.problem})`",
    catcher: { test: fileTest, title: damaged },
  },
  {
    id: "a damaged daemon.json's message spans the schema's lines",
    file: "packages/protocol/src/daemon-file.ts",
    find: "decoded(json).pipe(Effect.mapError((error) => damaged(problemOf(error))))",
    replace: "decoded(json).pipe(Effect.mapError((error) => damaged(error.message)))",
    catcher: { test: fileTest, title: damaged },
  },
  {
    id: "a request may hold 16 MB, not 16 MiB",
    file: "packages/protocol/src/max-request-bytes.ts",
    find: "16 * 1024 * 1024",
    replace: "16_000_000",
    catcher: {
      test: "apps/daemon/src/daemon.test.ts",
      title: "answers a request of up to 16 MiB, 16,777,216 bytes",
    },
  },
];
