// scripts/build-runtime.ts sets this with bun build --define; a run from source leaves it undeclared.
declare const PICO_RUNTIME_VERSION: string | undefined;

export const version = typeof PICO_RUNTIME_VERSION === "string" ? PICO_RUNTIME_VERSION : "dev";
