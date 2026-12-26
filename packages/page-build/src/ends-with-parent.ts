import * as ChildProcess from "effect/process/ChildProcess";

// A killed pico cannot stop its children. Its end of the pipe to this shell's stdin closes then, so a
// second shell waits for that and kills their process group, which detached makes one of its own.
const endsWithStdin =
  'exec 3<&0; { read -r line; kill -9 0; } <&3 >/dev/null 2>&1 & exec "$@" 3<&- </dev/null';

// A command that is killed when this process ends, however it ends.
export const endsWithParent = (
  command: ReadonlyArray<string>,
  options: { readonly cwd: string; readonly env: Readonly<Record<string, string>> },
) =>
  ChildProcess.make("/bin/sh", ["-c", endsWithStdin, "sh", ...command], {
    ...options,
    extendEnv: true,
    detached: true,
    killSignal: "SIGKILL",
  });
