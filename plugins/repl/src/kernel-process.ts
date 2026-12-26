import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { keepLast } from "./model-text.ts";
import { FromKernel, type Message, type ToKernel } from "./protocol.ts";

interface Printed {
  readonly text: string;
  readonly cut: number;
}

export interface KernelProcess {
  readonly pid: number;
  // Ends once the process has exited and its stdout and stderr are read, or two seconds after the exit.
  readonly inbox: Queue.Queue<Message, Cause.Done>;
  // The last outputLimit characters the process printed since the last take, also between cells.
  readonly takePrinted: () => Printed;
  // How the process ended, such as "exited with code 1", once it has.
  readonly ending: () => string | undefined;
  readonly send: (message: ToKernel) => void;
  readonly kill: () => void;
  names: ReadonlyArray<string>;
}

const main = Bun.fileURLToPath(new URL("../kernel/main.ts", import.meta.url));
const decode = Schema.decodeUnknownOption(FromKernel);
// How long the output of an exited kernel may still arrive, for a process that left its group.
const pipesGrace = 2000;

// What the process writes past the kernel's capture, such as a crash report, is output too.
const forward = (stream: ReadableStream<Uint8Array>, print: (text: string) => void) => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const read = async () => {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return;
      print(decoder.decode(chunk.value, { stream: true }));
    }
  };
  return { read: read(), cancel: () => reader.cancel().catch(() => undefined) };
};

export const spawnKernel = (cwd: string) =>
  Effect.gen(function* () {
    const inbox = yield* Queue.unbounded<Message, Cause.Done>();
    let printed: Printed = { text: "", cut: 0 };
    const print = (text: string) => {
      const { kept, cut } = keepLast(printed.text + text);
      printed = { text: kept, cut: printed.cut + cut };
    };
    const child = yield* Effect.try({
      try: () =>
        // cwd is the user's project, whose bunfig.toml and .env must not change the kernel.
        Bun.spawn(
          [process.execPath, "--no-env-file", "--config=/dev/null", main, String(process.pid)],
          {
            cwd,
            env: process.env,
            stdio: ["ignore", "pipe", "pipe"],
            // Its own process group, so that kill reaches the processes a cell starts.
            detached: true,
            serialization: "json",
            ipc: (message) => {
              const decoded = decode(message);
              if (decoded._tag === "None") return;
              if (decoded.value.type === "out") print(decoded.value.text);
              else Queue.offerUnsafe(inbox, decoded.value);
            },
          },
        ),
      catch: (error) => (error instanceof Error ? error.message : String(error)),
    });
    const kill = () => {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    let ending: string | undefined;
    const pipes = [forward(child.stdout, print), forward(child.stderr, print)];
    const read = Promise.allSettled(pipes.map((pipe) => pipe.read));
    void child.exited.then(async () => {
      ending =
        child.signalCode === null
          ? `exited with code ${child.exitCode}`
          : `was killed by ${child.signalCode}`;
      // A process the kernel started holds its pipes open until it dies with the kernel's group.
      kill();
      await Promise.race([read, Bun.sleep(pipesGrace)]);
      await Promise.all(pipes.map(({ cancel }) => cancel()));
      Queue.endUnsafe(inbox);
    });
    const kernel: KernelProcess = {
      pid: child.pid,
      inbox,
      takePrinted: () => {
        const taken = printed;
        printed = { text: "", cut: 0 };
        return taken;
      },
      ending: () => ending,
      send: (message) => {
        // A process that exits after the check refuses the message; its ended inbox tells the cell.
        try {
          if (ending === undefined) child.send(message);
        } catch {}
      },
      kill,
      names: [],
    };
    return kernel;
  });
