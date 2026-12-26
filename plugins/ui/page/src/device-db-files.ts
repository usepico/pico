// What a page's build puts beside page.js for deviceDb: the entry of worker.js, and wa-sqlite.wasm, which
// the worker compiles only from an application/wasm response.
export const worker = `${import.meta.dirname}/worker.ts`;
export const wasm = Bun.resolveSync("@effect/wa-sqlite/dist/wa-sqlite.wasm", import.meta.dirname);
