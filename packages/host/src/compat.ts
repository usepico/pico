export interface Built {
  readonly kernelApi: string;
  readonly effect: string;
}

const major = (version: string) => version.split(".", 1)[0];

export const incompatibility = (built: Built, running: Built): string | undefined => {
  if (!Bun.semver.satisfies(running.kernelApi, `^${built.kernelApi}`))
    return `it requires @pico/kernel-api ^${built.kernelApi}, but this pico has ${running.kernelApi}`;
  if (major(built.effect) !== major(running.effect))
    return `it was built with effect ${built.effect}, but this pico has effect ${running.effect}; the major versions must match`;
  return undefined;
};
