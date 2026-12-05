const connectTest = "packages/protocol/src/connect.test.ts";
const fileTest = "packages/protocol/src/daemon-file.test.ts";
const opens = "opens /rpc with the token as a query parameter";
const mismatch = "fails with ProtocolMismatch naming both versions";
const reads = "reads the pid, port, token and protocol version";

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
    find: "      .pipe(\n        Effect.catch((error) =>\n",
    replace:
      "      .pipe(\n        Effect.retry({ while: () => true }),\n        Effect.catch((error) =>\n",
    catcher: {
      test: connectTest,
      title: "fails with NotRunning when the daemon refuses the token",
    },
  },
  {
    id: "connect calls a daemon answer it cannot decode not running",
    file: "packages/protocol/src/connect.ts",
    find: '          error.reason._tag === "RpcClientDefect"\n',
    replace: "          false\n",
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
    find: '(error) => error.reason._tag === "NotFound",',
    replace: "() => false,",
    catcher: { test: fileTest, title: reads },
  },
  {
    id: "daemon.json drops its token",
    file: "packages/protocol/src/daemon-file.ts",
    find: "  token: Schema.String,\n",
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
    find: "RpcClient.layerProtocolSocket({ retryPolicy: Schedule.recurs(0) })",
    replace: "RpcClient.layerProtocolSocket()",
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
];
