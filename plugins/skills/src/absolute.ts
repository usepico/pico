export const absolute = process.platform === "win32" ? /^(?:[A-Za-z]:[\\/]|\\\\)/u : /^\//u;
