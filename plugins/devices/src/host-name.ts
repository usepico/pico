// @effect-diagnostics nodeBuiltinImport:off
import { spawn } from "node:child_process";
import { hostname } from "node:os";
import * as Effect from "effect/Effect";

const defaultHome = ".pico-next";

// macOS keeps the name its user chose, such as Harbor, where the hostname is a network name such as
// Harbor.local. Any failure of scutil, and every other platform, gives the hostname.
const computerName = Effect.acquireUseRelease(
  Effect.try(() =>
    spawn("scutil", ["--get", "ComputerName"], {
      stdio: ["ignore", "pipe", "ignore"],
      env: { ...process.env },
    }),
  ),
  (scutil) =>
    Effect.callback<string, string>((resume) => {
      let text = "";
      scutil.stdout.setEncoding("utf8");
      scutil.stdout.on("data", (chunk: string) => {
        text += chunk;
      });
      scutil.once("error", () => resume(Effect.fail("scutil could not run")));
      scutil.once("close", (exitCode) => {
        const name = text.trim();
        resume(
          exitCode !== 0 || name === "" ? Effect.fail("scutil gave no name") : Effect.succeed(name),
        );
      });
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
