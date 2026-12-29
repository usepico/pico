import * as Schema from "effect/Schema";

const windowsPath = /^(?:[A-Za-z]:[\\/]|[\\/]{2})/u;

export const isWindowsPath = (path: string) => windowsPath.test(path);

export const absoluteProject = (platform: string | undefined) =>
  Schema.String.check(
    platform === "win32"
      ? Schema.isPattern(/^(?:[A-Za-z]:[\\/]|[\\/]{2})/u, {
          expected: "an absolute path, such as C:\\Users\\me\\app",
        })
      : platform === undefined
        ? Schema.isPattern(/^(?:\/|[A-Za-z]:[\\/]|[\\/]{2})/u, {
            expected: "an absolute path, such as /Users/me/app or C:\\Users\\me\\app",
          })
        : Schema.isPattern(/^\//u, {
            expected: "an absolute path, such as /Users/me/app",
          }),
  );
