export const readLimit = 2000;
export const outputLimit = 30_000;
// pi-natives keeps the text of a file up to 4 MiB; past that it records only its tag.
export const snapshotLimit = 4 * 1024 * 1024;
