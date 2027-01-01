// oxlint-disable import/no-nodejs-modules -- a folder is watched with fs.watch, which reports a missing file name and an error that effect's FileSystem hides.
// @effect-diagnostics nodeBuiltinImport:off
import { watch } from "node:fs";
import { readdir, stat } from "node:fs/promises";

export const system = { watch, readdir, stat, looks: { file: 2000, folder: 5000 } };

export type Watcher = ReturnType<typeof watch>;
