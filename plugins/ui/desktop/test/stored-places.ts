// @effect-diagnostics nodeBuiltinImport:off
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import { readdir, readFile, writeFile } from "node:fs/promises";

// The rows of device_tab_places that a quit app left in its user data folder. The device database is a
// pool of files whose SQLite bytes start after a header of 4096 bytes, so each file is found by the SQLite
// header at that offset and read as a copy.
export const storedRows = (userData: string) =>
  Effect.promise(async () => {
    const copies: Array<Buffer> = [];
    const walk = async (dir: string): Promise<void> => {
      for (const entry of await readdir(dir, { withFileTypes: true })) {
        const path = `${dir}/${entry.name}`;
        if (entry.isDirectory()) await walk(path);
        else {
          const bytes = Buffer.from(await readFile(path));
          if (bytes.subarray(4096, 4111).toString() === "SQLite format 3")
            copies.push(bytes.subarray(4096));
        }
      }
    };
    await walk(userData);
    for (const [at, bytes] of copies.entries()) {
      const file = `${userData}/copy-${at}.db`;
      await writeFile(file, bytes);
      const database = new Database(file, { readonly: true });
      try {
        return database.query("SELECT tab, places FROM device_tab_places").all() as Array<{
          tab: string;
          places: string;
        }>;
      } catch {
        continue;
      } finally {
        database.close();
      }
    }
    return [];
  });
