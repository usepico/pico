// @effect-diagnostics nodeBuiltinImport:off
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { parsePatch } from "./patch.ts";

let home = "";
const git = (...args: ReadonlyArray<string>) =>
  execFileSync("git", args, {
    cwd: home,
    encoding: "utf8",
    maxBuffer: 1 << 26,
    stdio: ["ignore", "pipe", "ignore"],
    env: {
      PATH: process.env["PATH"] ?? "",
      HOME: home,
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_AUTHOR_NAME: "Mara Quay",
      GIT_AUTHOR_EMAIL: "mara@example.test",
      GIT_COMMITTER_NAME: "Mara Quay",
      GIT_COMMITTER_EMAIL: "mara@example.test",
    },
  });
const put = (name: string, content: string | Uint8Array) => {
  mkdirSync(dirname(join(home, name)), { recursive: true });
  writeFileSync(join(home, name), content);
};
const text = (count: number, mark = "") =>
  `${Array.from({ length: count }, (_, at) => `${mark}line ${at}`).join("\n")}\n`;
const bytes = (step: number) => Uint8Array.from({ length: 200 }, (_, at) => (at * step) % 256);

const names = [
  "plain.ts",
  "my file.txt",
  " lead.txt",
  "trail ",
  "tab\there.txt",
  'q"uote.txt',
  "back\\slash.txt",
  "né 文.txt",
  "a/x.ts",
  "b/x.ts",
  "w/x.ts",
  "dir/x b/y.txt",
  "x b/x",
  "a b",
  "a a",
  "dev/null",
  "-dash",
  "emoji😀.txt",
  "new\nline.txt",
  "a/a/a",
  "x -> y",
  "a",
];

type Change = readonly [string, (name: string) => void, (name: string) => void];
const changes: ReadonlyArray<Change> = [
  ["modify", (n) => put(n, text(20)), (n) => put(n, text(20).replace("line 3\n", "LINE\n"))],
  ["add", () => {}, (n) => put(n, text(3))],
  ["add empty", () => {}, (n) => put(n, "")],
  ["delete", (n) => put(n, text(3)), (n) => rmSync(join(home, n))],
  ["delete empty", (n) => put(n, ""), (n) => rmSync(join(home, n))],
  ["empty it", (n) => put(n, text(3)), (n) => put(n, "")],
  ["mode", (n) => put(n, text(3)), (n) => chmodSync(join(home, n), 0o755)],
  [
    "mode and modify",
    (n) => put(n, text(3)),
    (n) => {
      put(n, text(4));
      chmodSync(join(home, n), 0o755);
    },
  ],
  ["binary", (n) => put(n, bytes(3)), (n) => put(n, bytes(7))],
  ["binary add", () => {}, (n) => put(n, bytes(3))],
  ["binary delete", (n) => put(n, bytes(3)), (n) => rmSync(join(home, n))],
  [
    "rename",
    (n) => put(n, text(30)),
    (n) => {
      mkdirSync(join(home, "to"), { recursive: true });
      renameSync(join(home, n), join(home, "to", n.replaceAll("/", "_")));
    },
  ],
  [
    "rename and modify",
    (n) => put(n, text(30)),
    (n) => {
      rmSync(join(home, n));
      put(`moved/${n}`, text(30).replace("line 9\n", "NINE\n"));
    },
  ],
  [
    "binary rename",
    (n) => put(n, bytes(5)),
    (n) => {
      rmSync(join(home, n));
      put(`moved/${n}`, bytes(5));
    },
  ],
  ["copy", (n) => put(n, text(30)), (n) => put(`copy/${n}`, text(30))],
  [
    "type",
    (n) => put(n, text(3)),
    (n) => {
      rmSync(join(home, n));
      symlinkSync("somewhere", join(home, n));
    },
  ],
];

type Options = readonly [string, ReadonlyArray<string>, ReadonlyArray<string>];
const options: ReadonlyArray<Options> = [
  ["default", [], []],
  ["no prefix", [], ["--no-prefix"]],
  ["mnemonic prefix", ["-c", "diff.mnemonicPrefix=true"], []],
  ["old/ and new/", [], ["--src-prefix=old/", "--dst-prefix=new/"]],
  ["binary", [], ["--binary"]],
  ["binary with old/ and new/", [], ["--binary", "--src-prefix=old/", "--dst-prefix=new/"]],
  ["no prefix, binary", [], ["--binary", "--no-prefix"]],
  ["unquoted names", ["-c", "core.quotepath=false"], []],
  ["no context", [], ["-U0"]],
  ["full index", [], ["--full-index"]],
];

interface Shown {
  readonly change: string;
  readonly path: string;
  readonly from: string | undefined;
  readonly plus: number;
  readonly minus: number;
}

const letters: Readonly<Record<string, string>> = {
  M: "modified",
  A: "added",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "type",
};

// What git itself says of the patch: --name-status for the names and --numstat for the rows.
const gitsAnswer = (flags: ReadonlyArray<string>): ReadonlyArray<Shown> => {
  const status = git("diff", "--name-status", "-z", ...flags)
    .split("\0")
    .slice(0, -1);
  const numstat = git("diff", "--numstat", "-z", ...flags).split("\0");
  const answer: Array<Shown> = [];
  let at = 0;
  let stat = 0;
  while (at < status.length) {
    const letter = status[at++]?.charAt(0) ?? "";
    const first = status[at++] ?? "";
    const moved = letter === "R" || letter === "C";
    const last = moved ? (status[at++] ?? "") : first;
    const [plus = "0", minus = "0"] = (numstat[stat++] ?? "").split("\t");
    if (moved) stat += 2;
    answer.push({
      change: letters[letter] ?? letter,
      path: last,
      from: moved ? first : undefined,
      plus: Number(plus === "-" ? 0 : plus),
      minus: Number(minus === "-" ? 0 : minus),
    });
  }
  return answer;
};

const parsersAnswer = (patch: string) => {
  const parts = parsePatch(patch);
  const rows = (sign: string, hunks: ReadonlyArray<ReadonlyArray<{ sign: string }>>) =>
    hunks.flat().filter((row) => row.sign === sign).length;
  return {
    texts: parts.flatMap((part) => (part.kind === "text" ? [part.text] : [])),
    files: parts.flatMap((part): Array<Shown> =>
      part.kind === "file"
        ? [
            {
              change: part.file.change,
              path: part.file.path,
              from: part.file.from,
              plus: rows("+", part.file.hunks),
              minus: rows("-", part.file.hunks),
            },
          ]
        : [],
    ),
  };
};

const mismatches = (name: string, change: Change, chosen: ReadonlyArray<Options>) => {
  git("init", "-q", "-b", "main");
  put("zz", "z\n");
  change[1](name);
  git("add", "-A");
  git("commit", "-qm", "one");
  change[2](name);
  git("add", "-A");
  git("commit", "-qm", "two");
  const wrong: Array<string> = [];
  for (const [label, before, after] of chosen) {
    const flags = ["-M", "-C", "--find-copies-harder", "HEAD~1", "HEAD"];
    const patch = git(...before, "diff", ...after, ...flags);
    const want = gitsAnswer(flags);
    const { texts, files } = parsersAnswer(patch);
    const typed = want.some((each) => each.change === "type");
    const ok =
      texts.length === 0 &&
      (typed
        ? files.length === 2 && files.every((each) => each.path === want[0]?.path)
        : JSON.stringify(files) ===
          JSON.stringify(want.map((each) => ({ ...each, plus: each.plus, minus: each.minus }))));
    if (!ok) wrong.push(`${change[0]} of ${JSON.stringify(name)} with ${label}`);
  }
  return wrong;
};

const fresh = () => {
  home = mkdtempSync(join(tmpdir(), "diff-ui-names-"));
};

beforeAll(fresh);
afterAll(() => rmSync(home, { recursive: true, force: true }));

const each = (pairs: ReadonlyArray<readonly [string, Change]>, chosen: ReadonlyArray<Options>) => {
  const wrong: Array<string> = [];
  for (const [name, change] of pairs) {
    rmSync(home, { recursive: true, force: true });
    fresh();
    wrong.push(...mismatches(name, change, chosen));
  }
  return wrong;
};

const [modify = changes[0] as Change] = changes;
const defaults = options.filter(([label]) =>
  ["default", "no prefix", "mnemonic prefix"].includes(label),
);

describe("parsePatch compared with git's own answer", () => {
  it("gives the change, the names and the number of changed rows git gives, for each name with one change", () => {
    expect(
      each(
        names.map((name) => [name, modify] as const),
        defaults,
      ),
    ).toStrictEqual([]);
  }, 60000);

  it("gives them for a rename and a binary file whose names start or end with a space, in every option set", () => {
    const care = changes.filter(([label]) => ["rename", "binary rename"].includes(label));
    expect(
      each(
        [" lead.txt", "trail "].flatMap((name) => care.map((change) => [name, change] as const)),
        options,
      ),
    ).toStrictEqual([]);
  }, 60000);

  it("gives them for each change with names that need care, and for each option set", () => {
    expect(
      each(
        changes.map((change) => ["my file.txt", change] as const),
        options,
      ),
    ).toStrictEqual([]);
  }, 60000);
});
