import {
  access,
  constants,
  mkdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, resolve } from "node:path";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { HostList } from "./host-list.ts";

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(HostList));
const encode = Schema.encodeSync(Schema.fromJsonString(HostList, { space: 2 }));

export type Loaded =
  | { readonly _tag: "Missing" }
  | { readonly _tag: "Read"; readonly list: HostList }
  // A file that cannot be read, does not decode, names a key twice or has a current host that is not in it.
  | { readonly _tag: "Damaged"; readonly reason: string };

export type Saved =
  | { readonly _tag: "Saved" }
  | { readonly _tag: "Failed"; readonly reason: string };

const codeOf = (error: unknown) =>
  Predicate.hasProperty(error, "code") && Predicate.isString(error.code) ? error.code : undefined;

// Node words a failed call as "EACCES: permission denied, open '/path'". The reason is the part a person
// reads, without the path, which the caller names.
const reasonOf = (error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  const [, reason] = /^[A-Z]+: ([^,]+)/u.exec(message) ?? [];
  return reason ?? message;
};

export const readHosts = async (path: string): Promise<Loaded> => {
  let text: string;
  try {
    text = await readFile(path, "utf8");
  } catch (error) {
    return codeOf(error) === "ENOENT"
      ? { _tag: "Missing" }
      : { _tag: "Damaged", reason: reasonOf(error) };
  }
  const list = decode(text);
  return Option.isSome(list)
    ? { _tag: "Read", list: list.value }
    : { _tag: "Damaged", reason: "the file is damaged" };
};

// Where a write to the path lands: what a symlink points at, also when that is not there yet.
const written = async (path: string, links = 0): Promise<string> => {
  try {
    return await realpath(path);
  } catch (error) {
    if (codeOf(error) !== "ENOENT" || links === 40) throw error;
  }
  const link = await readlink(path).catch((error: unknown) => {
    if (codeOf(error) === "ENOENT" || codeOf(error) === "EINVAL") return undefined;
    throw error;
  });
  return link === undefined ? path : written(resolve(dirname(path), link), links + 1);
};

let writes = 0;

// Writes a temporary file beside the target and renames it over, so a reader never sees half a file. A rename
// replaces a read-only file and a symlink without a word, so the target is checked first, and a symlink is
// written through to what it points at.
export const writeHosts = async (path: string, list: HostList): Promise<Saved> => {
  let temporary: string | undefined;
  try {
    const target = await written(path);
    await mkdir(dirname(target), { recursive: true });
    await access(target, constants.W_OK).catch((error: unknown) => {
      if (codeOf(error) !== "ENOENT") throw error;
    });
    writes += 1;
    temporary = `${target}.${process.pid}.${writes}.tmp`;
    await writeFile(temporary, `${encode(list)}\n`, { flag: "wx" });
    await rename(temporary, target);
    return { _tag: "Saved" };
  } catch (error) {
    if (temporary !== undefined) await rm(temporary, { force: true });
    return { _tag: "Failed", reason: reasonOf(error) };
  }
};
