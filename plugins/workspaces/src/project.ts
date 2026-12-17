import * as Schema from "effect/Schema";

export const absoluteProject = (platform: string) =>
  Schema.String.check(
    platform === "win32"
      ? Schema.isPattern(/^(?:[A-Za-z]:[\\/]|[\\/]{2})/u, {
          expected: "an absolute path, such as C:\\Users\\me\\app",
        })
      : Schema.isPattern(/^\//u, {
          expected: "an absolute path, such as /Users/me/app",
        }),
  );
