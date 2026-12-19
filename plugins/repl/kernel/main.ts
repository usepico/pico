// oxlint-disable import/no-nodejs-modules -- This runs as a Bun process of its own, outside Effect, and needs node:vm to run each cell in the global scope.
// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
import { Console } from "node:console";
import * as vm from "node:vm";

const beatEvery = 100;
const picoCheckEvery = 250;
const reserved = "tools";

type FromPlugin =
  | { readonly type: "cell"; readonly cell: number; readonly code: string }
  | { readonly type: "reply"; readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly type: "reply"; readonly id: number; readonly ok: false; readonly error: string };

interface Cell {
  readonly calls: Set<Promise<void>>;
}

// The plugin starts this file with BUN_BE_BUN=1 so that a compiled pico-runtime runs it as bun does,
// and with PICO_PID because this process's parent pid turns into launchd's when pico exits, which can
// happen before this line runs; a program a cell starts must inherit neither.
const pico = Number(process.env["PICO_PID"]);
delete process.env["BUN_BE_BUN"];
delete process.env["PICO_PID"];

const send = (message: Record<string, unknown>) => {
  process.send?.(message);
};

const capture = () => {
  const decoder = new TextDecoder();
  return (chunk: string | Uint8Array, ...rest: Array<unknown>): boolean => {
    const text =
      typeof chunk === "string"
        ? decoder.decode() + chunk
        : decoder.decode(chunk, { stream: true });
    if (text !== "") send({ type: "out", text });
    const callback = rest.find((arg) => typeof arg === "function");
    if (typeof callback === "function")
      queueMicrotask(() => Reflect.apply(callback, undefined, []));
    return true;
  };
};
process.stdout.write = capture() as typeof process.stdout.write;
process.stderr.write = capture() as typeof process.stderr.write;
// Bun's own console writes to the file descriptors, past process.stdout.write.
Object.assign(globalThis, {
  console: new Console({ stdout: process.stdout, stderr: process.stderr }),
});

let active: Cell | undefined;
let requests = 0;
const replies = new Map<
  number,
  { readonly resolve: (value: unknown) => void; readonly reject: (error: Error) => void }
>();

const request = (message: Record<string, unknown>): Promise<unknown> => {
  const cell = active;
  if (cell === undefined)
    return Promise.reject(
      new Error(
        `${reserved} works only while a cell runs; await each call in the cell that makes it`,
      ),
    );
  const id = ++requests;
  const { promise, resolve, reject } = Promise.withResolvers<unknown>();
  replies.set(id, { resolve, reject });
  send({ ...message, id });
  const settled = promise.then(
    () => undefined,
    () => undefined,
  );
  cell.calls.add(settled);
  void settled.then(() => cell.calls.delete(settled));
  return promise;
};

const asJson = (input: unknown): unknown => JSON.parse(JSON.stringify(input ?? {}));

const tools = Object.freeze({
  call: (name: unknown, input?: unknown): Promise<unknown> => {
    if (typeof name !== "string")
      return Promise.reject(new TypeError(`${reserved}.call takes a tool name string`));
    try {
      return request({ type: "call", name, input: asJson(input) });
    } catch (error) {
      return Promise.reject(error);
    }
  },
  search: (query: unknown): Promise<unknown> =>
    typeof query === "string"
      ? request({ type: "search", query })
      : Promise.reject(new TypeError(`${reserved}.search takes a query string`)),
});

Object.defineProperty(globalThis, reserved, {
  get: () => tools,
  set: () => {
    throw new TypeError(`${reserved} is reserved for calling tools; pick another name`);
  },
  enumerable: false,
  configurable: false,
});

const baseline = new Set(Object.keys(globalThis));
const transpiler = new Bun.Transpiler({ loader: "ts", replMode: true });

// Bun's stack starts with the source line that threw, which for a cell is the transpiled code.
const report = (error: unknown) => {
  if (!(error instanceof Error) || error.stack === undefined)
    return `Uncaught ${Bun.inspect(error)}`;
  const lines = error.stack.split("\n");
  const first = Math.max(
    0,
    lines.findIndex((line) => line.startsWith(`${error.name}:`) || line === error.name),
  );
  const runner = lines.findIndex(
    (line, at) =>
      at > first &&
      line.trimStart().startsWith("at ") &&
      (line.includes("runInThisContext") || line.includes(import.meta.path)),
  );
  return lines.slice(first, runner === -1 ? undefined : runner).join("\n");
};

process.on("uncaughtException", (error) => process.stderr.write(`${report(error)}\n`));
process.on("unhandledRejection", (error) => process.stderr.write(`${report(error)}\n`));
// pico went away without killing this process group, so the processes cells started die with it.
process.on("disconnect", () => {
  try {
    process.kill(-process.pid, "SIGKILL");
  } catch {
    process.exit(0);
  }
});
// A cell that never yields keeps disconnect from firing, so a thread of its own watches for pico's exit.
const watchdog = `setInterval(() => {
  if (process.ppid === ${pico}) return;
  try {
    process.kill(-process.pid, "SIGKILL");
  } catch {
    process.kill(process.pid, "SIGKILL");
  }
}, ${picoCheckEvery});`;
new Worker(URL.createObjectURL(new Blob([watchdog], { type: "text/javascript" }))).unref();

const plain = new Bun.Transpiler({ loader: "ts" });
const spaced = (text: string) => text.replaceAll(/\s+/gu, " ").trim();
const valueAt = "\n    value: ";

// Bun's replMode turns a trailing declaration into an assignment that returns the assigned value,
// so the cell's code printed without replMode tells `let n = 1` from `n = 1`.
const endsInDeclaration = (code: string, script: string) => {
  const start = script.lastIndexOf(valueAt);
  if (start === -1) return false;
  const value = spaced(script.slice(start + valueAt.length, script.lastIndexOf("\n  };")));
  const printed = spaced(plain.transformSync(code));
  if (!printed.endsWith(`${value};`)) return /^[\w$]+ = class\b/u.test(value);
  const before = printed.slice(0, -value.length - 1).trimEnd();
  return /(?:^|[\s;{}])(?:const|let|var|using)$|,$/u.test(before);
};

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  (typeof value === "object" || typeof value === "function") &&
  value !== null &&
  "then" in value &&
  typeof value.then === "function";

const evaluate = async (code: string) => {
  try {
    const script = transpiler.transformSync(code);
    const result: unknown = await vm.runInThisContext(script, {
      filename: "[cell]",
      importModuleDynamically: (specifier: string) =>
        import(Bun.resolveSync(specifier, process.cwd())),
    } as vm.RunningScriptOptions);
    if (endsInDeclaration(code, script)) return { ok: true };
    const last =
      typeof result === "object" && result !== null && "value" in result ? result.value : undefined;
    const value = isThenable(last) ? await last : last;
    return value === undefined ? { ok: true } : { ok: true, value: Bun.inspect(value) };
  } catch (error) {
    return { ok: false, value: report(error) };
  }
};

const run = async (cell: number, code: string) => {
  const running: Cell = { calls: new Set() };
  active = running;
  const beats = setInterval(() => {
    if (running.calls.size > 0) send({ type: "beat" });
  }, beatEvery);
  const ended = await evaluate(code);
  while (running.calls.size > 0) await Promise.all(running.calls);
  clearInterval(beats);
  active = undefined;
  const names = Object.keys(globalThis).filter((name) => !baseline.has(name));
  send({ type: "done", cell, ...ended, names });
};

let cells = Promise.resolve();
process.on("message", (message: FromPlugin) => {
  if (message.type === "cell") {
    cells = cells.then(() => run(message.cell, message.code));
    return;
  }
  const waiting = replies.get(message.id);
  replies.delete(message.id);
  if (waiting === undefined) return;
  if (message.ok) waiting.resolve(message.value);
  else waiting.reject(new Error(message.error));
});
