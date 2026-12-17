import type * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { FromKernel, type ToKernel } from "./protocol.ts";

export interface KernelProcess {
  readonly pid: number;
  // Ends once the process has exited and its stdout and stderr are read, or two seconds after the exit.
  readonly inbox: Queue.Queue<FromKernel, Cause.Done>;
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
const forward = (
  stream: ReadableStream<Uint8Array>,
  inbox: Queue.Queue<FromKernel, Cause.Done>,
) => {
  const reader = stream.getReader();
  const decoder = new TextDecoder();
  const read = async () => {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) return;
      Queue.offerUnsafe(inbox, {
        type: "out",
        text: decoder.decode(chunk.value, { stream: true }),
      });
    }
  };
  return { read: read(), cancel: () => reader.cancel().catch(() => undefined) };
};

export const spawnKernel = (cwd: string) =>
  Effect.gen(function* () {
    const inbox = yield* Queue.unbounded<FromKernel, Cause.Done>();
    const child = yield* Effect.try({
      try: () =>
        Bun.spawn([process.execPath, main], {
          cwd,
          env: { ...process.env, BUN_BE_BUN: "1" },
          stdio: ["ignore", "pipe", "pipe"],
          // Its own process group, so that kill reaches the processes a cell starts.
          detached: true,
          serialization: "json",
          ipc: (message) => {
            const decoded = decode(message);
            if (decoded._tag === "Some") Queue.offerUnsafe(inbox, decoded.value);
          },
        }),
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
    const pipes = [forward(child.stdout, inbox), forward(child.stderr, inbox)];
    const read = Promise.allSettled(pipes.map((pipe) => pipe.read));
    void child.exited.then(async () => {
      // A process the kernel started holds its pipes open until it dies with the kernel's group.
      kill();
      await Promise.race([read, Bun.sleep(pipesGrace)]);
      await Promise.all(pipes.map(({ cancel }) => cancel()));
      ending =
        child.signalCode === null
          ? `exited with code ${child.exitCode}`
          : `was killed by ${child.signalCode}`;
      Queue.endUnsafe(inbox);
    });
    const kernel: KernelProcess = {
      pid: child.pid,
      inbox,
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
