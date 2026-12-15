export interface Built {
  readonly kernelApi: string;
  readonly effect: string;
}

const numbers = (version: string) => version.split(/[.+-]/u, 3).map(Number);

// Whether have satisfies ^wanted, as npm reads a caret range.
const caret = (have: string, wanted: string) => {
  const [major = 0, minor = 0, patch = 0] = numbers(wanted);
  const [hasMajor = 0, hasMinor = 0, hasPatch = 0] = numbers(have);
  const fixed = major > 0 ? 1 : minor > 0 ? 2 : 3;
  const same = [hasMajor === major, hasMinor === minor, hasPatch === patch].slice(0, fixed);
  const newer =
    hasMajor !== major
      ? hasMajor > major
      : hasMinor !== minor
        ? hasMinor > minor
        : hasPatch >= patch;
  return same.every(Boolean) && newer;
};

export const incompatibility = (built: Built, running: Built): string | undefined => {
  if (!caret(running.kernelApi, built.kernelApi))
    return `it requires @pico/kernel-api ^${built.kernelApi}, but this pico has ${running.kernelApi}`;
  if (numbers(built.effect)[0] !== numbers(running.effect)[0])
    return `it was built with effect ${built.effect}, but this pico has effect ${running.effect}; the major versions must match`;
  return undefined;
};
