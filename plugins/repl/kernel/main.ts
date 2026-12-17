// oxlint-disable import/no-nodejs-modules -- This runs as a Bun process of its own, outside Effect, and needs node:vm to run each cell in the global scope.
// @effect-diagnostics nodeBuiltinImport:off
import { Console } from "node:console";
import * as vm from "node:vm";

const outputLimit = 30_000;
const namesLimit = 200;
const reserved = "tools";

type FromPlugin =
  | { readonly type: "cell"; readonly cell: number; readonly code: string }
  | { readonly type: "reply"; readonly id: number; readonly ok: true; readonly value: unknown }
  | { readonly type: "reply"; readonly id: number; readonly ok: false; readonly error: string };

interface Cell {
  readonly calls: Set<Promise<void>>;
}

// The plugin starts this file with BUN_BE_BUN=1 so that a compiled pico-runtime runs it as bun does;
// a program a cell starts must not inherit it.
delete process.env["BUN_BE_BUN"];

const send = (message: Record<string, unknown>) => {
  process.send?.(message);
};

const decoder = new TextDecoder();
const captured = (chunk: string | Uint8Array, ...rest: Array<unknown>): boolean => {
  send({ type: "out", text: typeof chunk === "string" ? chunk : decoder.decode(chunk) });
  const callback = rest.find((arg) => typeof arg === "function");
  if (typeof callback === "function") queueMicrotask(() => Reflect.apply(callback, undefined, []));
  return true;
};
process.stdout.write = captured as typeof process.stdout.write;
process.stderr.write = captured as typeof process.stderr.write;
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
    (line) => line.includes("runInThisContext") || line.includes(import.meta.path),
  );
  return lines.slice(first, runner === -1 ? undefined : runner).join("\n");
};

process.on("uncaughtException", (error) => process.stderr.write(`${report(error)}\n`));
process.on("unhandledRejection", (error) => process.stderr.write(`${report(error)}\n`));
process.on("disconnect", () => process.exit(0));

// Bun's replMode turns a trailing declaration into an assignment that returns the assigned value.
const endsInAssignment = (script: string) => {
  const start = script.lastIndexOf("\n    value: ");
  if (start === -1) return false;
  return /^(?:[\w$]+|\{[^]*\}|\[[^]*\]) = /u.test(script.slice(start + "\n    value: ".length));
};

const shown = (value: unknown) => {
  const text = Bun.inspect(value);
  return text.length <= outputLimit
    ? text
    : `${text.slice(0, outputLimit)}… [${text.length - outputLimit} more characters]`;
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
    if (endsInAssignment(script)) return { ok: true };
    const last =
      typeof result === "object" && result !== null && "value" in result ? result.value : undefined;
    const value = isThenable(last) ? await last : last;
    return value === undefined ? { ok: true } : { ok: true, value: shown(value) };
  } catch (error) {
    return { ok: false, error: report(error) };
  }
};

const run = async (cell: number, code: string) => {
  const running: Cell = { calls: new Set() };
  active = running;
  const ended = await evaluate(code);
  while (running.calls.size > 0) await Promise.all(running.calls);
  active = undefined;
  const names = Object.keys(globalThis)
    .filter((name) => !baseline.has(name))
    .slice(0, namesLimit);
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
