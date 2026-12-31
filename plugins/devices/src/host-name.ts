import { hostname } from "node:os";
import * as Effect from "effect/Effect";

const defaultHome = ".pico-next";

// macOS keeps the name its user chose, such as Harbor, where the hostname is a network name such as
// Harbor.local. Any failure of scutil, and every other platform, gives the hostname.
const computerName = Effect.acquireUseRelease(
  Effect.try(() => {
    const env = { ...process.env };
    return Bun.spawn(
      [Bun.which("scutil", { PATH: env["PATH"] ?? "" }) ?? "scutil", "--get", "ComputerName"],
      {
        stdin: "ignore",
        stdout: "pipe",
        stderr: "ignore",
        env,
      },
    );
  }),
  (scutil) =>
    Effect.tryPromise(async () => {
      const [text, exitCode] = await Promise.all([
        new Response(scutil.stdout).text(),
        scutil.exited,
      ]);
      const name = text.trim();
      if (exitCode !== 0 || name === "") throw new Error("scutil gave no name");
      return name;
    }),
  (scutil) => Effect.sync(() => scutil.kill()),
).pipe(
  Effect.timeout("5 seconds"),
  Effect.orElseSucceed(() => hostname()),
);

const parentOf = (path: string) => path.replace(/[\\/]+$/u, "").replace(/[\\/][^\\/]*$/u, "");

// What a device shows for this pico: the computer's name, and the home's folder when it is not the
// default one, so that two homes on one computer differ.
export const hostNameOf = (home: string, userHome: string) =>
  Effect.map(
    Effect.suspend(() => (process.platform === "darwin" ? computerName : Effect.sync(hostname))),
    (name) => {
      const folder =
        home
          .replace(/[\\/]+$/u, "")
          .split(/[\\/]/u)
          .pop() ?? "";
      const isDefault =
        folder === defaultHome && parentOf(home) === userHome.replace(/[\\/]+$/u, "");
      return isDefault ? name : `${name}/${folder.replace(/^\./u, "")}`;
    },
  );
