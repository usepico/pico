import * as ChildProcess from "effect/process/ChildProcess";

// A killed pico cannot stop its children. Its end of the pipe to this shell's stdin closes then, so a
// second shell waits for that and kills their process group, which detached makes one of its own.
const endsWithStdin =
  'exec 3<&0; { read -r line; kill -9 0; } <&3 >/dev/null 2>&1 & exec "$@" 3<&- </dev/null';

// Windows has no sh, so the command runs as it is, and only the launcher's job object ends it.
export const endsWithParent = (
  [program, ...args]: readonly [string, ...Array<string>],
  options: { readonly cwd: string; readonly env: Readonly<Record<string, string>> },
  platform: NodeJS.Platform = process.platform,
) =>
  platform === "win32"
    ? ChildProcess.make(program, args, {
        ...options,
        extendEnv: true,
        killSignal: "SIGKILL",
      })
    : ChildProcess.make("/bin/sh", ["-c", endsWithStdin, "sh", program, ...args], {
        ...options,
        extendEnv: true,
        detached: true,
        killSignal: "SIGKILL",
      });
