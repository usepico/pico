// A browser, where a plugin's ./ui imports this API, has no process to ask which system the daemon runs
// on, so it accepts the paths of both.
const platform = typeof process === "undefined" ? undefined : process.platform;

export const absolute =
  platform === undefined || platform === "win32" ? /^(?:\/|[A-Za-z]:[\\/]|\\\\)/u : /^\//u;
