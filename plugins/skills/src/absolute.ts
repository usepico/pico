// A browser, where a plugin's ./ui imports this API, has no process.
const platform = typeof process === "undefined" ? "" : process.platform;

export const absolute = platform === "win32" ? /^(?:[A-Za-z]:[\\/]|\\\\)/u : /^\//u;
