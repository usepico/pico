import * as Schema from "effect/Schema";

const windowsPath = /^(?:[A-Za-z]:[\\/]|[\\/]{2})/u;
const posixPath = /^\//u;
const eitherPath = new RegExp(`${posixPath.source}|${windowsPath.source}`, "u");

export const isWindowsPath = (path: string) => windowsPath.test(path);

const rule = (platform: string | undefined) => {
  if (platform === "win32") {
    return { pattern: windowsPath, expected: "an absolute path, such as C:\\Users\\me\\app" };
  }
  if (platform === undefined) {
    return {
      pattern: eitherPath,
      expected: "an absolute path, such as /Users/me/app or C:\\Users\\me\\app",
    };
  }
  return { pattern: posixPath, expected: "an absolute path, such as /Users/me/app" };
};

export const absoluteProject = (platform: string | undefined) => {
  const { pattern, expected } = rule(platform);
  return Schema.String.check(Schema.isPattern(pattern, { expected }));
};
