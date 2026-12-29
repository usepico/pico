import { spawnSync } from "node:child_process";
import * as Schema from "effect/Schema";

const testFile = /\.test\.tsx?$|\.type-test\.ts$|(?:^|\/)test\//u;
const codeFile = /\.(?:tsx?|rs)$/u;
const isSource = (path: string): boolean => codeFile.test(path) && !testFile.test(path);

const Entry = Schema.Struct({
  file: Schema.optional(Schema.String),
  find: Schema.String,
  replace: Schema.String,
});
const Catalog = Schema.Struct({
  mutant: Schema.optional(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        file: Schema.String,
        find: Schema.String,
        replace: Schema.String,
        also: Schema.optional(Schema.Array(Entry)),
      }),
    ),
  ),
});
const Config = Schema.Struct({ catalogs: Schema.Array(Schema.String) });
const decodeCatalog = Schema.decodeUnknownSync(Catalog);
const decodeConfig = Schema.decodeUnknownSync(Config);

type Diff = {
  readonly removed: ReadonlyMap<string, ReadonlyArray<string>>;
  readonly added: ReadonlyMap<string, ReadonlyArray<number>>;
};

const push = <V>(map: Map<string, V[]>, key: string, value: V): void => {
  map.set(key, map.get(key) ?? []);
  map.get(key)?.push(value);
};

// git ends a ---/+++ path that holds a space with a tab.
const diffPath = (row: string): string => row.slice(6).replace(/\t$/u, "");

const parseDiff = (text: string): Diff => {
  const removed = new Map<string, string[]>();
  const added = new Map<string, number[]>();
  let from = "";
  let to = "";
  let oldLeft = 0;
  let newLeft = 0;
  let line = 0;
  for (const row of text.split("\n")) {
    if (oldLeft > 0 || newLeft > 0) {
      if (row.startsWith("-")) {
        push(removed, from, row.slice(1));
        oldLeft--;
      } else if (row.startsWith("+")) {
        push(added, to, line++);
        newLeft--;
      }
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/u.exec(row);
    if (hunk !== null) {
      oldLeft = Number(hunk[1] ?? 1);
      line = Number(hunk[2]);
      newLeft = Number(hunk[3] ?? 1);
    } else if (row.startsWith("--- ")) from = diffPath(row);
    else if (row.startsWith("+++ ")) to = diffPath(row);
  }
  return { removed, added };
};

const lexeme =
  /\/\/.*|\/\*.*?(?:\*\/|$)|"((?:[^"\\]|\\.)*)"?|'((?:[^'\\]|\\.)*)'?|`((?:[^`\\]|\\.)*)`?|(?<![\w$])([A-Za-z_$][\w$]*)/gu;

const oneName = /^[\w$@./:-]+$/u;

const tokens = (line: string): ReadonlyArray<string> =>
  [...line.matchAll(lexeme)].flatMap(([, double, single, template, word]) => {
    const string = double ?? single ?? template;
    return word !== undefined
      ? [word]
      : string !== undefined && oneName.test(string)
        ? [`"${string}"`]
        : [];
  });

type Probe = { readonly where: string; readonly lines: ReadonlyArray<string> };

type At = "base" | "head";
type Read = (at: At, path: string) => string | undefined;
type Repo = {
  readonly diff: string;
  readonly files: (at: At) => ReadonlyArray<string>;
  readonly read: Read;
};

const glob = (patterns: ReadonlyArray<string>, path: string): boolean =>
  patterns.some((pattern) => new Bun.Glob(pattern).match(path));

const expectProbes = (
  path: string,
  lines: ReadonlyArray<string>,
  at: ReadonlyArray<number>,
): Probe[] =>
  lines.flatMap((text, index) =>
    text.includes("@ts-expect-error") && (at.includes(index + 1) || at.includes(index + 2))
      ? [
          {
            where: `${path}:${index + 1} @ts-expect-error test`,
            lines: lines.slice(index, index + 2),
          },
        ]
      : [],
  );

const mutatedLines = (text: string, find: string, replace: string): ReadonlyArray<string> => {
  const at = text.indexOf(find);
  const mutated = text.slice(0, at) + replace + text.slice(at + find.length);
  const first = text.slice(0, at).split("\n").length - 1;
  return mutated.split("\n").slice(first, first + replace.split("\n").length);
};

const mutants = (text: string | undefined) =>
  (text === undefined ? [] : (decodeCatalog(Bun.TOML.parse(text)).mutant ?? [])).map((mutant) => ({
    id: mutant.id,
    entries: [mutant, ...(mutant.also ?? [])].map((entry) => ({
      file: entry.file ?? mutant.file,
      find: entry.find,
      replace: entry.replace,
    })),
  }));

const mutantProbes = (path: string, read: Read, before: ReadonlySet<string>): Probe[] => {
  const head = read("head", path) ?? "";
  const headers = head
    .split("\n")
    .flatMap((line, index) => (/^\[\[mutant\]\]\s*$/u.test(line) ? [index + 1] : []));
  return mutants(head).flatMap((mutant, index) =>
    mutant.entries
      .filter((entry) => isSource(entry.file) && !before.has(JSON.stringify(entry)))
      .map((entry) => ({
        where: `${path}:${headers[index]} mutant '${mutant.id}'`,
        lines: mutatedLines(read("head", entry.file) ?? "", entry.find, entry.replace),
      })),
  );
};

const checkAbsence = ({ diff, files, read }: Repo): ReadonlyArray<string> => {
  const { removed, added } = parseDiff(diff);
  const headLines = (path: string) => (read("head", path) ?? "").split("\n");
  const catalogs = decodeConfig(Bun.TOML.parse(read("head", "catchwire.toml") ?? "")).catalogs;
  const before = new Set(
    files("base")
      .filter((path) => glob(catalogs, path))
      .flatMap((path) => mutants(read("base", path)))
      .flatMap((mutant) => mutant.entries.map((entry) => JSON.stringify(entry))),
  );
  const probes = [...added].flatMap(([path, at]) =>
    glob(catalogs, path)
      ? mutantProbes(path, read, before)
      : testFile.test(path) && codeFile.test(path)
        ? expectProbes(path, headLines(path), at)
        : [],
  );
  const headTokens = new Set(files("head").filter(isSource).flatMap(headLines).flatMap(tokens));
  const gone = new Set(
    [...removed]
      .flatMap(([path, lines]) => (isSource(path) ? lines.flatMap(tokens) : []))
      .filter((token) => !headTokens.has(token)),
  );
  return probes.flatMap(({ where, lines }) => {
    const names = [...new Set(lines.flatMap(tokens).filter((token) => gone.has(token)))];
    return names.length === 0
      ? []
      : [
          `${where} names ${names.map((name) => `\`${name}\``).join(", ")}, which this change removed from the source code; delete it: a change that deletes something adds no test or mutant that checks it stays gone.`,
        ];
  });
};

const git = (root: string, args: ReadonlyArray<string>, input?: string): string => {
  const result = spawnSync("git", args, { cwd: root, input, encoding: "utf8", maxBuffer: 1 << 30 });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr.trim()}`);
  return result.stdout;
};

// git cat-file --batch prints "<object> blob <size in bytes>", the content and a newline per name.
const readAll = (root: string, names: ReadonlyArray<string>): ReadonlyMap<string, string> => {
  const out = spawnSync("git", ["cat-file", "--batch"], {
    cwd: root,
    input: names.join("\n") + "\n",
    maxBuffer: 1 << 30,
  }).stdout;
  const contents = new Map<string, string>();
  let at = 0;
  for (const name of names) {
    const end = out.indexOf("\n", at);
    const size = /^\S+ blob (\d+)$/u.exec(out.subarray(at, end).toString("utf8"))?.[1];
    at = end + 1;
    if (size === undefined) continue;
    contents.set(name, out.subarray(at, at + Number(size)).toString("utf8"));
    at += Number(size) + 1;
  }
  return contents;
};

const repoAt = (root: string, base: string, head: string): Repo => {
  const from = git(root, ["merge-base", base, head]).trim();
  const diff = git(root, [
    "-c",
    "core.quotePath=false",
    "diff",
    "--no-renames",
    "--no-ext-diff",
    "--no-color",
    "--src-prefix=a/",
    "--dst-prefix=b/",
    "--unified=0",
    from,
    head,
  ]);
  const list = (rev: string) =>
    git(root, ["ls-tree", "-r", "-z", "--name-only", rev]).split("\0").filter(Boolean);
  const files = { base: list(from), head: list(head) };
  const changed = diff
    .split("\n")
    .filter((row) => row.startsWith("+++ b/"))
    .map(diffPath);
  const contents = readAll(root, [
    ...[...files.head.filter(isSource), ...changed, "catchwire.toml"].map(
      (path) => `${head}:${path}`,
    ),
    ...files.base.filter((path) => path.endsWith(".toml")).map((path) => `${from}:${path}`),
  ]);
  return {
    diff,
    files: (at) => files[at],
    read: (at, path) => contents.get(`${at === "head" ? head : from}:${path}`),
  };
};

if (import.meta.main) {
  const [base = "HEAD^", head = "HEAD"] = process.argv.slice(2);
  const problems = checkAbsence(repoAt(process.cwd(), base, head));
  for (const problem of problems) console.error(problem);
  if (problems.length > 0) process.exit(1);
}
// temp C
