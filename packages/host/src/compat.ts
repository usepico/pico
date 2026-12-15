import * as Schema from "effect/Schema";

const numeric = "0|[1-9]\\d*";
const prerelease = `(?:${numeric}|\\d*[a-zA-Z-][0-9a-zA-Z-]*)`;

// semver.org's grammar; Bun.semver accepts versions it rejects, such as 00.1.0 and 0.1.0-.
export const Version = Schema.String.check(
  Schema.isPattern(
    new RegExp(
      `^(?:${numeric})\\.(?:${numeric})\\.(?:${numeric})(?:-${prerelease}(?:\\.${prerelease})*)?(?:\\+[0-9a-zA-Z-]+(?:\\.[0-9a-zA-Z-]+)*)?$`,
      "u",
    ),
    { expected: "a version such as 1.2.3" },
  ),
);

export const Built = Schema.Struct({ kernelApi: Version, effect: Version });
export type Built = typeof Built.Type;

const major = (version: string) => version.split(".", 1)[0];

export const incompatibility = (built: Built, running: Built): string | undefined => {
  if (!Bun.semver.satisfies(running.kernelApi, `^${built.kernelApi}`))
    return `it requires @usepico/kernel-api ^${built.kernelApi}, but this pico has ${running.kernelApi}`;
  if (major(built.effect) !== major(running.effect))
    return `it was built with effect ${built.effect}, but this pico has effect ${running.effect}; the major versions must match`;
  return undefined;
};
